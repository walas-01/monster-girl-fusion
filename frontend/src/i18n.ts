export type Language = 'en' | 'es'

const english = {
  appName: 'MonsterFusion',
  documentTitle: 'MonsterFusion — Getting ready',
  preparationMessage: 'We are preparing the foundation of the game. There is nothing to play yet.',
  checkingSession: 'Checking your session...',
  signInPrompt: 'Sign in with Google to continue.',
  pendingUsername: 'Choose your permanent username.',
  usernameLabel: 'Username',
  usernameHelp: 'Use 3–20 letters, numbers or underscores, including at least one letter or number.',
  usernameSubmit: 'Create account',
  cancelRegistration: 'Cancel registration',
  usernameSubmitting: 'Creating your account...',
  usernameInvalid: 'This username does not meet the requirements.',
  usernameTaken: 'This username is already taken. Please choose another.',
  usernameError: 'Could not confirm your username. Please try again.',
  sessionError: 'Could not check your session. Please try again.',
  retry: 'Try again',
  pageNotFound: 'Page not found.',
  backToHome: 'Back to home',
  languageLabel: 'Language',
  englishOption: 'English',
  spanishOption: 'Español',
  googleUnavailable:'Google sign-in is unavailable. Please try again.',
  googleSignInError: 'Google sign-in could not be completed. Please try again.',
  signingIn: 'Signing in...',
  signedInAs: 'Signed in as:',
  signOut: 'Sign out',
  signingOut: 'Signing out...',
  signOutError: 'Could not sign out. Please try again.',
  loadingSummary: 'Loading player information...',
  summaryError: 'Could not load player information. Please try again.',
  monsters: 'Monsters',
  crystals: 'Crystals',
  mushrooms: 'Mushrooms',
  souls: 'Souls',
  home: 'Home',
  eggs: 'Eggs',
  fusion: 'Fusion',
  expeditions: 'Expeditions',
  navigation: 'Game navigation',
  openUserMenu: 'Open user menu',
  closeUserMenu: 'Close user menu',
  userMenu: 'User menu',
  myMonsters: 'My Monsters',
  loadingMonsters: 'Loading monsters...',
  monstersError: 'Could not load monsters. Please try again.',
  noMonsters: 'You do not have any monsters yet.',
  sortMonsters: 'Sort monsters',
  tierAscending: 'Tier ascending',
  tierDescending: 'Tier descending',
  sortByType: 'Type',
  monsterHp: 'HP',
  monsterAttack: 'ATK',
  monsterSpeed: 'SPD',
  monsterAim: 'AIM',
  typeNormal: 'Normal',
  typeSlime: 'Slime',
  typeFur: 'Fur',
  typeFeather: 'Feather',
  typeScales: 'Scales',
  typeQuills: 'Quills',
  typeSynthetic: 'Synthetic',
  monsterDetails: 'Monster Details',
  selectMonsterDetails: 'Select a monster to see its details.',
  selectMonsterRecipes: 'Select a monster to see its recipes.',
  selectMonsterFusions: 'Select a monster to see its possible fusions.',
  loadingMonsterDetails: 'Loading monster details...',
  monsterDetailsError: 'Could not load monster details. Please try again.',
  monsterNotFound: 'This monster is no longer available.',
  fusionRecipe: 'Fusion Recipe',
  noFusionRecipes: 'No fusion recipes are available for this monster.',
  canFuseInto: 'Can Fuse Into',
  noFusionResults: 'No fusion results are available for this monster.',
  unknownMonster: 'Unknown',
  unknownTier: 'Unknown tier',
  unknownType: 'Unknown type',
  tierLabel: 'Tier',
  plus: 'plus',
  produces: 'produces',
}

export const translations: Record<Language, typeof english> = {
  en: english,
  es: {
    appName: 'MonsterFusion',
    documentTitle: 'MonsterFusion — Preparando el juego',
    preparationMessage: 'Estamos preparando la base del juego. Todavía no hay contenido jugable.',
    checkingSession: 'Comprobando tu sesión...',
    signInPrompt: 'Inicia sesión con Google para continuar.',
    pendingUsername: 'Elige tu nombre de usuario permanente.',
    usernameLabel: 'Nombre de usuario',
    usernameHelp: 'Usa entre 3 y 20 letras, números o guiones bajos, incluido al menos una letra o número.',
    usernameSubmit: 'Crear cuenta',
    cancelRegistration: 'Cancelar registro',
    usernameSubmitting: 'Creando tu cuenta...',
    usernameInvalid: 'Este nombre de usuario no cumple los requisitos.',
    usernameTaken: 'Este nombre de usuario ya está ocupado. Elige otro.',
    usernameError: 'No se pudo confirmar tu nombre de usuario. Inténtalo de nuevo.',
    sessionError: 'No se pudo comprobar tu sesión. Inténtalo de nuevo.',
    retry: 'Intentar de nuevo',
    pageNotFound: 'Página no encontrada.',
    backToHome: 'Volver al inicio',
    languageLabel: 'Idioma',
    englishOption: 'English',
    spanishOption: 'Español',
    googleUnavailable:'El acceso con Google no está disponible. Inténtalo de nuevo.',
    googleSignInError: 'No se pudo completar el acceso con Google. Inténtalo de nuevo.',
    signingIn: 'Iniciando sesión...',
    signedInAs: 'Sesión iniciada como:',
    signOut: 'Cerrar sesión',
    signingOut: 'Cerrando sesión...',
    signOutError: 'No se pudo cerrar la sesión. Inténtalo de nuevo.',
    loadingSummary: 'Cargando información del jugador...',
    summaryError: 'No se pudo cargar la información del jugador. Inténtalo de nuevo.',
    monsters: 'Monstruos',
    crystals: 'Cristales',
    mushrooms: 'Hongos',
    souls: 'Almas',
    home: 'Inicio',
    eggs: 'Huevos',
    fusion: 'Fusión',
    expeditions: 'Expediciones',
    navigation: 'Navegación del juego',
    openUserMenu: 'Abrir menú de usuario',
    closeUserMenu: 'Cerrar menú de usuario',
    userMenu: 'Menú de usuario',
    myMonsters: 'Mis monstruos',
    loadingMonsters: 'Cargando monstruos...',
    monstersError: 'No se pudieron cargar los monstruos. Inténtalo de nuevo.',
    noMonsters: 'Todavía no tienes monstruos.',
    sortMonsters: 'Ordenar monstruos',
    tierAscending: 'Tier ascendente',
    tierDescending: 'Tier descendente',
    sortByType: 'Tipo',
    monsterHp: 'HP',
    monsterAttack: 'ATK',
    monsterSpeed: 'SPD',
    monsterAim: 'AIM',
    typeNormal: 'Normal',
    typeSlime: 'Baba',
    typeFur: 'Pelaje',
    typeFeather: 'Plumas',
    typeScales: 'Escamas',
    typeQuills: 'Púas',
    typeSynthetic: 'Sintético',
    monsterDetails: 'Detalles del monstruo',
    selectMonsterDetails: 'Selecciona un monstruo para ver sus detalles.',
    selectMonsterRecipes: 'Selecciona un monstruo para ver sus recetas.',
    selectMonsterFusions: 'Selecciona un monstruo para ver sus posibles fusiones.',
    loadingMonsterDetails: 'Cargando detalles del monstruo...',
    monsterDetailsError: 'No se pudieron cargar los detalles. Inténtalo de nuevo.',
    monsterNotFound: 'Este monstruo ya no está disponible.',
    fusionRecipe: 'Recetas de fusión',
    noFusionRecipes: 'No hay recetas de fusión disponibles para este monstruo.',
    canFuseInto: 'Posibles fusiones',
    noFusionResults: 'No hay resultados de fusión disponibles para este monstruo.',
    unknownMonster: 'Desconocido',
    unknownTier: 'Tier desconocido',
    unknownType: 'Tipo desconocido',
    tierLabel: 'Tier',
    plus: 'más',
    produces: 'produce',
  },
}

const languageStorageKey = 'monster-girl.language'

export function getInitialLanguage(): Language {
  try {
    const savedLanguage = window.localStorage.getItem(languageStorageKey)

    if (savedLanguage === 'en' || savedLanguage === 'es') {
      return savedLanguage
    }
  } catch {
    // Storage restrictions must not prevent browser-language detection.
  }

  const preferences = window.navigator.languages
  const browserLanguages = preferences.length > 0 ? preferences : [window.navigator.language]

  for (const preference of browserLanguages) {
    const language = preference.toLowerCase().split('-')[0]

    if (language === 'en' || language === 'es') {
      return language
    }
  }

  return 'en'
}

export function saveLanguage(language: Language): void {
  try {
    window.localStorage.setItem(languageStorageKey, language)
  } catch {
    // The selected language still works for this page when storage is unavailable.
  }
}
