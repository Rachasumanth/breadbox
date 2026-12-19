export const LINE_FOLLOWER_SKETCH = `// Breadbox template: line-following robot (Arduino Uno/Nano)
const uint8_t ENA = 5, IN1 = 6, IN2 = 7, ENB = 9, IN3 = 8, IN4 = 4;
const uint8_t LEFT_SENSOR = 2, RIGHT_SENSOR = 3;

void setMotors(int leftSpeed, int rightSpeed) {
  digitalWrite(IN1, leftSpeed >= 0 ? HIGH : LOW);
  digitalWrite(IN2, leftSpeed >= 0 ? LOW : HIGH);
  digitalWrite(IN3, rightSpeed >= 0 ? HIGH : LOW);
  digitalWrite(IN4, rightSpeed >= 0 ? LOW : HIGH);
  analogWrite(ENA, min(abs(leftSpeed), 255));
  analogWrite(ENB, min(abs(rightSpeed), 255));
}

void setup() {
  pinMode(ENA, OUTPUT); pinMode(IN1, OUTPUT); pinMode(IN2, OUTPUT);
  pinMode(ENB, OUTPUT); pinMode(IN3, OUTPUT); pinMode(IN4, OUTPUT);
  pinMode(LEFT_SENSOR, INPUT); pinMode(RIGHT_SENSOR, INPUT);
  Serial.begin(9600);
  Serial.println("Line follower ready");
}

void loop() {
  int left = digitalRead(LEFT_SENSOR);
  int right = digitalRead(RIGHT_SENSOR);
  if (left == HIGH && right == HIGH) {
    setMotors(180, 180);
    Serial.println("FORWARD");
  } else if (left == LOW && right == HIGH) {
    setMotors(60, 180);
    Serial.println("LEFT");
  } else if (left == HIGH && right == LOW) {
    setMotors(180, 60);
    Serial.println("RIGHT");
  } else {
    setMotors(0, 0);
    Serial.println("STOP");
  }
  delay(100);
}
`;

export const OBSTACLE_ROVER_SKETCH = `// Breadbox template: obstacle-avoiding rover with servo scan
#include <Servo.h>

Servo scanServo;
// ENB is on D11 (Timer2 OC2A) because the Servo library owns Timer1 (D9/D10 PWM).
const uint8_t ENA = 5, IN1 = 6, IN2 = 7, ENB = 11, IN3 = 8, IN4 = 4;
const uint8_t TRIG = 10, ECHO = 12, SERVO_PIN = 3;

void setMotors(int leftSpeed, int rightSpeed) {
  digitalWrite(IN1, leftSpeed >= 0 ? HIGH : LOW);
  digitalWrite(IN2, leftSpeed >= 0 ? LOW : HIGH);
  digitalWrite(IN3, rightSpeed >= 0 ? HIGH : LOW);
  digitalWrite(IN4, rightSpeed >= 0 ? LOW : HIGH);
  analogWrite(ENA, min(abs(leftSpeed), 255));
  analogWrite(ENB, min(abs(rightSpeed), 255));
}

float readDistanceCm() {
  digitalWrite(TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  unsigned long duration = pulseIn(ECHO, HIGH, 30000UL);
  if (duration == 0) return 999.0;
  return duration * 0.0343 / 2.0;
}

void setup() {
  pinMode(ENA, OUTPUT); pinMode(IN1, OUTPUT); pinMode(IN2, OUTPUT);
  pinMode(ENB, OUTPUT); pinMode(IN3, OUTPUT); pinMode(IN4, OUTPUT);
  pinMode(TRIG, OUTPUT); pinMode(ECHO, INPUT);
  scanServo.attach(SERVO_PIN);
  scanServo.write(90);
  Serial.begin(9600);
  Serial.println("Rover ready");
}

void loop() {
  float distance = readDistanceCm();
  if (distance < 20.0) {
    setMotors(0, 0);
    Serial.print("Obstacle at ");
    Serial.print(distance, 0);
    Serial.println(" cm");
    scanServo.write(45);
    delay(300);
    scanServo.write(135);
    delay(300);
    scanServo.write(90);
  } else {
    setMotors(170, 170);
  }
  delay(100);
}
`;

export const WEATHER_STATION_SKETCH = `// Breadbox template: weather station (DHT22 + OLED + buzzer + LED)
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <DHT.h>

#define DHTPIN 2
#define DHTTYPE DHT22
#define BUZZER 8
#define LED_PIN 13

DHT dht(DHTPIN, DHTTYPE);
Adafruit_SSD1306 display(128, 64, &Wire, -1);

void setup() {
  pinMode(BUZZER, OUTPUT);
  pinMode(LED_PIN, OUTPUT);
  Serial.begin(9600);
  dht.begin();
  Wire.begin();
  if (display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(0, 0);
    display.println("Weather Station");
    display.display();
  } else {
    Serial.println("OLED not found");
  }
  Serial.println("Weather station ready");
}

void loop() {
  digitalWrite(LED_PIN, HIGH);
  float t = dht.readTemperature();
  float h = dht.readHumidity();
  if (!isnan(t) && !isnan(h)) {
    Serial.print("T=");
    Serial.print(t, 1);
    Serial.print("C H=");
    Serial.print(h, 0);
    Serial.println("%");
    display.clearDisplay();
    display.setCursor(0, 0);
    display.print("Temp: ");
    display.print(t, 1);
    display.println(" C");
    display.print("Hum:  ");
    display.print(h, 0);
    display.println(" %");
    display.display();
    if (t > 35.0) {
      tone(BUZZER, 2400, 200);
    }
  }
  digitalWrite(LED_PIN, LOW);
  delay(1000);
}
`;

export const PLANT_WATERER_SKETCH = `// Breadbox template: smart plant waterer (soil moisture + relay + pump + LCD)
#include <Wire.h>
#include <LiquidCrystal_I2C.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);
const uint8_t SOIL_AO = A0;
const uint8_t RELAY = 7;
const uint8_t BUTTON = 2;

void setup() {
  pinMode(RELAY, OUTPUT);
  pinMode(BUTTON, INPUT_PULLUP);
  Serial.begin(9600);
  lcd.init();
  lcd.backlight();
  lcd.setCursor(0, 0);
  lcd.print("Smart Plant");
  lcd.setCursor(0, 1);
  lcd.print("Waterer ready");
  Serial.println("Plant waterer ready");
}

void loop() {
  int moisture = analogRead(SOIL_AO);
  // Resistive probe: wetter soil conducts more → lower AO voltage/reading.
  bool dry = moisture > 500;
  bool manual = digitalRead(BUTTON) == LOW;
  if (dry || manual) {
    digitalWrite(RELAY, HIGH);
    Serial.println("PUMP ON");
  } else {
    digitalWrite(RELAY, LOW);
    Serial.println("PUMP OFF");
  }
  delay(250);
}
`;

export const SMART_DUSTBIN_SKETCH = `// Breadbox template: smart dustbin (ultrasonic + servo lid + OLED + buzzer)
#include <Wire.h>
#include <Servo.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

Servo lidServo;
Adafruit_SSD1306 display(128, 64, &Wire, -1);
const uint8_t TRIG = 9, ECHO = 10, SERVO_PIN = 3, BUZZER = 8;

float readDistanceCm() {
  digitalWrite(TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  unsigned long duration = pulseIn(ECHO, HIGH, 30000UL);
  if (duration == 0) return 999.0;
  return duration * 0.0343 / 2.0;
}

void setup() {
  pinMode(TRIG, OUTPUT); pinMode(ECHO, INPUT); pinMode(BUZZER, OUTPUT);
  lidServo.attach(SERVO_PIN);
  lidServo.write(0);
  Serial.begin(9600);
  Wire.begin();
  if (display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(0, 0);
    display.println("Smart Dustbin");
    display.display();
  }
  Serial.println("Smart dustbin ready");
}

void loop() {
  float distance = readDistanceCm();
  if (distance < 25.0) {
    lidServo.write(90);
    tone(BUZZER, 2000, 100);
    Serial.println("LID OPEN");
  } else {
    lidServo.write(0);
    Serial.println("LID CLOSED");
  }
  delay(300);
}
`;

export const ESP32_WEATHER_STATION_SKETCH = `// Breadbox template: ESP32 Wi-Fi weather station (DHT22 + OLED + buzzer)
#include <WiFi.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <DHT.h>

#define DHTPIN 16
#define DHTTYPE DHT22
#define BUZZER 25
#define WIFI_SSID "Breadbox-Lab"
#define WIFI_PASS "breadbox123"

DHT dht(DHTPIN, DHTTYPE);
Adafruit_SSD1306 display(128, 64, &Wire, -1);

void setup() {
  pinMode(BUZZER, OUTPUT);
  Serial.begin(115200);
  dht.begin();
  Wire.begin(21, 22);
  if (display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(0, 0);
    display.println("ESP32 Weather");
    display.display();
  }
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 5000) {
    delay(100);
  }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("WiFi connected: ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println("WiFi offline - continuing");
  }
  Serial.println("ESP32 weather station ready");
}

void loop() {
  float t = dht.readTemperature();
  float h = dht.readHumidity();
  if (!isnan(t) && !isnan(h)) {
    Serial.print("T=");
    Serial.print(t, 1);
    Serial.print("C H=");
    Serial.print(h, 0);
    Serial.println("%");
    display.clearDisplay();
    display.setCursor(0, 0);
    display.print("Temp: ");
    display.print(t, 1);
    display.println(" C");
    display.print("Hum:  ");
    display.print(h, 0);
    display.println(" %");
    display.display();
    if (t > 35.0) tone(BUZZER, 2400, 200);
  }
  delay(2000);
}
`;

export const PICO_BLINK_BUTTON_SKETCH = `// Breadbox template: Raspberry Pi Pico blink + button + buzzer (RP2040)
const uint8_t LED_PIN = 15;
const uint8_t BUTTON_PIN = 14;
const uint8_t BUZZER_PIN = 13;

void setup() {
  pinMode(LED_PIN, OUTPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  Serial.begin(115200);
  Serial.println("Pico ready");
}

void loop() {
  bool pressed = digitalRead(BUTTON_PIN) == LOW;
  if (pressed) {
    digitalWrite(LED_PIN, HIGH);
    digitalWrite(BUZZER_PIN, HIGH);
    Serial.println("pressed");
    delay(100);
  } else {
    digitalWrite(BUZZER_PIN, LOW);
    digitalWrite(LED_PIN, HIGH);
    delay(250);
    digitalWrite(LED_PIN, LOW);
    delay(250);
  }
}
`;

export const ESP32_BLINK_BUTTON_SKETCH = `// Breadbox template: ESP32 blink + button + buzzer (no Wi-Fi, QEMU-simulatable)
const uint8_t LED_PIN = 18;
const uint8_t BUTTON_PIN = 16;
const uint8_t BUZZER_PIN = 19;

void setup() {
  pinMode(LED_PIN, OUTPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  Serial.begin(115200);
  Serial.println("ESP32 ready");
}

void loop() {
  bool pressed = digitalRead(BUTTON_PIN) == LOW;
  if (pressed) {
    digitalWrite(LED_PIN, HIGH);
    digitalWrite(BUZZER_PIN, HIGH);
    Serial.println("pressed");
    delay(100);
  } else {
    digitalWrite(BUZZER_PIN, LOW);
    digitalWrite(LED_PIN, HIGH);
    delay(250);
    digitalWrite(LED_PIN, LOW);
    delay(250);
    Serial.println("tick");
  }
}
`;
