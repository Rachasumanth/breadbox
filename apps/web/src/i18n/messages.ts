// SPDX-License-Identifier: AGPL-3.0-only
export interface PluralMessage {
  zero?: string;
  one: string;
  other: string;
}

export type MessageValue = string | PluralMessage;

export const en = {
  // App shell & top bar
  'app.name': 'Breadbox',
  'app.tagline': 'Verification-gated IoT robotics workspace',
  'app.untitledProject': 'Untitled Project',
  'app.guestMode': 'Local Guest Mode',
  'app.readOnly': 'Read-only view',

  // Modes
  'mode.design': 'Design',
  'mode.wire': 'Wire',
  'mode.code': 'Code',
  'mode.simulate': 'Simulate',

  // Save & sync status
  'status.saved': 'Saved',
  'status.saving': 'Saving…',
  'status.dirty': 'Unsaved changes',
  'status.synced': 'Synced',
  'status.syncing': 'Syncing…',
  'status.offlineLocal': 'Offline — changes saved locally',
  'status.peersOnline': {
    zero: 'No collaborators online',
    one: '{count} collaborator online',
    other: '{count} collaborators online',
  },

  // File & top bar actions
  'menu.file': 'File',
  'menu.newProject': 'New project',
  'menu.openProject': 'Open project',
  'menu.duplicate': 'Duplicate',
  'menu.importConfig': 'Import configuration',
  'menu.preferences': 'Preferences',
  'menu.unitsMetric': 'Units: Metric (mm)',
  'menu.unitsImperial': 'Units: Imperial (in)',
  'menu.shortcuts': 'Keyboard shortcuts',
  'menu.dashboard': 'Dashboard',
  'menu.share': 'Share',
  'menu.classroom': 'Classroom',
  'action.undo': 'Undo',
  'action.redo': 'Redo',
  'action.export': 'Export',
  'action.cancel': 'Cancel',
  'action.save': 'Save',
  'action.close': 'Close',
  'action.retry': 'Retry',
  'action.delete': 'Delete',
  'action.confirm': 'Confirm',
  'action.search': 'Search',
  'action.commandPalette': 'Command palette',

  // Panels & workspace entities
  'panel.parts': 'Parts',
  'panel.inspector': 'Inspector',
  'panel.assembly': 'Assembly',
  'panel.agent': 'Agent',
  'panel.chat': 'Team chat',
  'panel.telemetry': 'Telemetry',
  'panel.costDashboard': 'Cost & usage',
  'entity.components': {
    zero: 'No components',
    one: '{count} component',
    other: '{count} components',
  },
  'entity.wires': {
    zero: 'No wires',
    one: '{count} wire',
    other: '{count} wires',
  },

  // Verification & diagnostics
  'verify.ok': 'All checks passed',
  'verify.running': 'Verifying design…',
  'verify.errors': {
    zero: 'No errors',
    one: '{count} error',
    other: '{count} errors',
  },
  'verify.warnings': {
    zero: 'No warnings',
    one: '{count} warning',
    other: '{count} warnings',
  },
  'verify.summary': '{errors} errors, {warnings} warnings',
  'verify.applyFix': 'Apply fix',

  // Agent & cost
  'agent.placeholder': 'Describe the circuit or behavior you want to build…',
  'agent.run': 'Run agent',
  'agent.stop': 'Stop',
  'agent.proposalReady': 'Proposal ready for review',
  'agent.accept': 'Accept proposal',
  'agent.reject': 'Reject proposal',
  'agent.costSummary': '{tokens} tokens · ${cost} USD',
  'agent.budgetWarning': 'Approaching budget limit ({percent}%)',
  'agent.budgetExceeded': 'Budget limit exceeded ({percent}%)',

  // Auth & sharing
  'auth.signIn': 'Sign in',
  'auth.signOut': 'Sign out',
  'auth.verifyEmail': 'Sign in with Google to enable cloud sync',
  'auth.welcomeUser': 'Signed in as {name}',
  'share.title': 'Share project',
  'share.copyLink': 'Copy link',
  'share.linkCopied': 'Link copied to clipboard',

  // Simulation
  'sim.play': 'Run simulation',
  'sim.pause': 'Pause simulation',
  'sim.reset': 'Reset simulation',
  'sim.elapsed': 'Elapsed: {seconds}s',

  // Errors & empty states
  'error.generic': 'Something went wrong. Please try again.',
  'error.network': 'Network error. Check your connection and retry.',
  'error.unauthorized': 'Please sign in to perform this action.',
  'error.forbidden': 'You do not have permission to access this resource.',
  'error.notFound': 'The requested item "{item}" was not found.',
  'error.rateLimited': {
    one: 'Too many requests. Try again in {count} second.',
    other: 'Too many requests. Try again in {count} seconds.',
  },
  'error.loadFailed': 'Failed to load {target}.',
  'error.boundaryTitle': 'This panel encountered an error',
  'empty.noResults': 'No results matching "{query}".',
  'empty.noUsageData': 'No usage data recorded yet.',
} as const satisfies Record<string, MessageValue>;

export type MessageKey = keyof typeof en;

export const es = {
  // App shell & top bar
  'app.name': 'Breadbox',
  'app.tagline': 'Espacio de trabajo de robótica IoT verificado',
  'app.untitledProject': 'Proyecto sin título',
  'app.guestMode': 'Modo invitado local',
  'app.readOnly': 'Vista de solo lectura',

  // Modes
  'mode.design': 'Diseño',
  'mode.wire': 'Cableado',
  'mode.code': 'Código',
  'mode.simulate': 'Simular',

  // Save & sync status
  'status.saved': 'Guardado',
  'status.saving': 'Guardando…',
  'status.dirty': 'Cambios sin guardar',
  'status.synced': 'Sincronizado',
  'status.syncing': 'Sincronizando…',
  'status.offlineLocal': 'Sin conexión — cambios guardados localmente',
  'status.peersOnline': {
    zero: 'Sin colaboradores en línea',
    one: '{count} colaborador en línea',
    other: '{count} colaboradores en línea',
  },

  // File & top bar actions
  'menu.file': 'Archivo',
  'menu.newProject': 'Nuevo proyecto',
  'menu.openProject': 'Abrir proyecto',
  'menu.duplicate': 'Duplicar',
  'menu.importConfig': 'Importar configuración',
  'menu.preferences': 'Preferencias',
  'menu.unitsMetric': 'Unidades: Métrico (mm)',
  'menu.unitsImperial': 'Unidades: Imperial (pulg)',
  'menu.shortcuts': 'Atajos de teclado',
  'menu.dashboard': 'Panel',
  'menu.share': 'Compartir',
  'menu.classroom': 'Aula',
  'action.undo': 'Deshacer',
  'action.redo': 'Rehacer',
  'action.export': 'Exportar',
  'action.cancel': 'Cancelar',
  'action.save': 'Guardar',
  'action.close': 'Cerrar',
  'action.retry': 'Reintentar',
  'action.delete': 'Eliminar',
  'action.confirm': 'Confirmar',
  'action.search': 'Buscar',
  'action.commandPalette': 'Paleta de comandos',

  // Panels & workspace entities
  'panel.parts': 'Piezas',
  'panel.inspector': 'Inspector',
  'panel.assembly': 'Ensamblaje',
  'panel.agent': 'Agente',
  'panel.chat': 'Chat de equipo',
  'panel.telemetry': 'Telemetría',
  'panel.costDashboard': 'Costo y uso',
  'entity.components': {
    zero: 'Sin componentes',
    one: '{count} componente',
    other: '{count} componentes',
  },
  'entity.wires': {
    zero: 'Sin cables',
    one: '{count} cable',
    other: '{count} cables',
  },

  // Verification & diagnostics
  'verify.ok': 'Todas las comprobaciones pasaron',
  'verify.running': 'Verificando diseño…',
  'verify.errors': {
    zero: 'Sin errores',
    one: '{count} error',
    other: '{count} errores',
  },
  'verify.warnings': {
    zero: 'Sin advertencias',
    one: '{count} advertencia',
    other: '{count} advertencias',
  },
  'verify.summary': '{errors} errores, {warnings} advertencias',
  'verify.applyFix': 'Aplicar corrección',

  // Agent & cost
  'agent.placeholder': 'Describe el circuito o comportamiento que quieres construir…',
  'agent.run': 'Ejecutar agente',
  'agent.stop': 'Detener',
  'agent.proposalReady': 'Propuesta lista para revisar',
  'agent.accept': 'Aceptar propuesta',
  'agent.reject': 'Rechazar propuesta',
  'agent.costSummary': '{tokens} tokens · ${cost} USD',
  'agent.budgetWarning': 'Cerca del límite de presupuesto ({percent}%)',
  'agent.budgetExceeded': 'Límite de presupuesto superado ({percent}%)',

  // Auth & sharing
  'auth.signIn': 'Iniciar sesión',
  'auth.signOut': 'Cerrar sesión',
  'auth.verifyEmail': 'Verifica tu correo para activar la sincronización en la nube',
  'auth.welcomeUser': 'Sesión iniciada como {name}',
  'share.title': 'Compartir proyecto',
  'share.copyLink': 'Copiar enlace',
  'share.linkCopied': 'Enlace copiado al portapapeles',

  // Simulation
  'sim.play': 'Ejecutar simulación',
  'sim.pause': 'Pausar simulación',
  'sim.reset': 'Reiniciar simulación',
  'sim.elapsed': 'Transcurrido: {seconds}s',

  // Errors & empty states
  'error.generic': 'Algo salió mal. Inténtalo de nuevo.',
  'error.network': 'Error de red. Revisa tu conexión e inténtalo de nuevo.',
  'error.unauthorized': 'Inicia sesión para realizar esta acción.',
  'error.forbidden': 'No tienes permiso para acceder a este recurso.',
  'error.notFound': 'No se encontró el elemento solicitado "{item}".',
  'error.rateLimited': {
    one: 'Demasiadas solicitudes. Intenta de nuevo en {count} segundo.',
    other: 'Demasiadas solicitudes. Intenta de nuevo en {count} segundos.',
  },
  'error.loadFailed': 'No se pudo cargar {target}.',
  'error.boundaryTitle': 'Este panel encontró un error',
  'empty.noResults': 'No hay resultados para "{query}".',
  'empty.noUsageData': 'Aún no hay datos de uso registrados.',
} as const satisfies Record<MessageKey, MessageValue>;

export const SUPPORTED_LOCALES = ['en', 'es'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const MESSAGES: Record<Locale, Record<MessageKey, MessageValue>> = {
  en,
  es,
};
