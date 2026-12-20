import base64
import json
import os
import boto3

REGION = os.environ.get("AWS_REGION") or os.environ.get("REGION") or "ap-south-1"
AMI_ID = os.environ.get("AMI_ID", "")
SUBNET_ID = os.environ["SUBNET_ID"]
SECURITY_GROUP_ID = os.environ["SECURITY_GROUP_ID"]
INSTANCE_PROFILE = os.environ.get("INSTANCE_PROFILE", "breadbox-ec2-profile")
FAILOVER_TOKEN = os.environ["FAILOVER_TOKEN"]
INSTANCE_TYPE = os.environ.get("INSTANCE_TYPE", "t3.medium")

ec2 = boto3.client("ec2", region_name=REGION)

USER_DATA = """#!/usr/bin/env bash
set -euo pipefail
exec > >(tee -a /var/log/breadbox-failover.log) 2>&1
export AWS_REGION=ap-south-1
export AWS_DEFAULT_REGION=ap-south-1
ENV_JSON=/tmp/breadbox-env.json
for _ in $(seq 1 60); do
  if aws ssm get-parameter --name /breadbox/production/env --with-decryption --output json > "$ENV_JSON" 2>/dev/null; then
    break
  fi
  sleep 5
done
jq -r '.Parameter.Value' "$ENV_JSON" > /opt/breadbox/.env
rm -f "$ENV_JSON"
chmod 600 /opt/breadbox/.env
chown breadbox:breadbox /opt/breadbox/.env
mkdir -p /opt/breadbox/.data
chown -R breadbox:breadbox /opt/breadbox/.data
ORIGIN_SECRET=$(sed -n 's/^ORIGIN_SHARED_SECRET=//p' /opt/breadbox/.env | tail -1 | tr -d '\\r')
cat > /etc/nginx/sites-available/breadbox <<NGINX
map \\$http_upgrade \\$connection_upgrade {
  default upgrade;
  '' close;
}
server {
  listen 80 default_server;
  listen [::]:80 default_server;
  server_name _;
  if (\\$http_x_api_key != "$ORIGIN_SECRET") {
    return 403;
  }
  location / {
    proxy_pass http://127.0.0.1:4311;
    proxy_http_version 1.1;
    proxy_set_header Upgrade \\$http_upgrade;
    proxy_set_header Connection \\$connection_upgrade;
    proxy_set_header X-Real-IP \\$remote_addr;
    proxy_set_header X-Forwarded-For \\$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    proxy_buffering off;
    proxy_request_buffering off;
  }
}
NGINX
nginx -t
systemctl enable --now nginx.service
systemctl enable --now breadbox.service
"""


def respond(status, payload):
    return {
        "statusCode": status,
        "headers": {"content-type": "application/json", "cache-control": "no-store"},
        "body": json.dumps(payload),
    }


def authorized(event):
    headers = {str(k).lower(): str(v) for k, v in (event.get("headers") or {}).items()}
    presented = headers.get("x-breadbox-failover-token", "")
    if not presented:
        auth = headers.get("authorization", "")
        if auth.lower().startswith("bearer "):
            presented = auth[7:].strip()
    return bool(presented) and presented == FAILOVER_TOKEN


def body_json(event):
    try:
        return json.loads(event.get("body") or "{}")
    except Exception:
        return {}


def failover_instances():
    response = ec2.describe_instances(
        Filters=[
            {"Name": "tag:Application", "Values": ["Breadbox"]},
            {"Name": "tag:Role", "Values": ["failover"]},
            {"Name": "instance-state-name", "Values": ["pending", "running", "stopping", "stopped"]},
        ]
    )
    instances = []
    for reservation in response.get("Reservations", []):
        instances.extend(reservation.get("Instances", []))
    return instances


def instance_info(instance):
    state = instance.get("State", {}).get("Name", "unknown")
    public_dns = instance.get("PublicDnsName") or ""
    return {
        "instanceId": instance.get("InstanceId"),
        "state": state,
        "origin": f"http://{public_dns}" if state == "running" and public_dns else None,
    }


def start_backup():
    existing = failover_instances()
    if existing:
        instance = existing[0]
        state = instance.get("State", {}).get("Name")
        if state == "stopped":
            ec2.start_instances(InstanceIds=[instance["InstanceId"]])
        return instance_info(instance)

    if not AMI_ID:
        raise RuntimeError("No stopped Breadbox failover replica exists and AMI_ID is not configured")
    response = ec2.run_instances(
        ImageId=AMI_ID,
        InstanceType=INSTANCE_TYPE,
        MinCount=1,
        MaxCount=1,
        SubnetId=SUBNET_ID,
        SecurityGroupIds=[SECURITY_GROUP_ID],
        IamInstanceProfile={"Name": INSTANCE_PROFILE},
        UserData=base64.b64encode(USER_DATA.encode("utf-8")).decode("ascii"),
        InstanceInitiatedShutdownBehavior="terminate",
        CreditSpecification={"CpuCredits": "standard"},
        MetadataOptions={"HttpTokens": "required", "HttpPutResponseHopLimit": 2, "HttpEndpoint": "enabled"},
        TagSpecifications=[
            {
                "ResourceType": "instance",
                "Tags": [
                    {"Key": "Name", "Value": "breadbox-failover"},
                    {"Key": "Application", "Value": "Breadbox"},
                    {"Key": "Role", "Value": "failover"},
                    {"Key": "ManagedBy", "Value": "CloudflareFailover"},
                ],
            }
        ],
    )
    return instance_info(response["Instances"][0])


def status_for(instance_id=None):
    if instance_id:
        response = ec2.describe_instances(InstanceIds=[instance_id])
        instances = [i for r in response.get("Reservations", []) for i in r.get("Instances", [])]
    else:
        instances = failover_instances()
    if not instances:
        return {"instanceId": None, "state": "terminated", "origin": None}
    return instance_info(instances[0])


def stop_backup(instance_id=None):
    if instance_id:
        response = ec2.describe_instances(InstanceIds=[instance_id])
        instances = [i for r in response.get("Reservations", []) for i in r.get("Instances", [])]
        tags = {t.get("Key"): t.get("Value") for t in instances[0].get("Tags", [])} if instances else {}
        if tags.get("Application") != "Breadbox" or tags.get("Role") != "failover":
            raise ValueError("Refusing to stop an instance that is not a Breadbox failover clone")
        ids = [instance_id]
    else:
        ids = [i["InstanceId"] for i in failover_instances()]
    if ids:
        ec2.stop_instances(InstanceIds=ids)
    return {"ok": True, "stopped": ids}


def handler(event, context):
    if not authorized(event):
        return respond(401, {"ok": False, "error": "Unauthorized"})
    method = (event.get("requestContext", {}).get("http", {}).get("method") or event.get("httpMethod") or "GET").upper()
    path = event.get("rawPath") or event.get("path") or "/"
    action = path.rstrip("/").split("/")[-1]
    body = body_json(event)
    try:
        if method == "POST" and action == "start":
            result = start_backup()
            result["ok"] = True
            return respond(200, result)
        if method == "POST" and action == "status":
            result = status_for(body.get("instanceId"))
            result["ok"] = True
            return respond(200, result)
        if method == "POST" and action == "stop":
            return respond(200, stop_backup(body.get("instanceId")))
        return respond(404, {"ok": False, "error": "Unknown action"})
    except Exception as exc:
        return respond(500, {"ok": False, "error": str(exc)})
