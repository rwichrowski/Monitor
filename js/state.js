// Globalny stan aplikacji — współdzielony między wszystkimi skryptami.
// Plik musi być ładowany jako pierwszy (po config.js).
let auth, db;
let currentUser = null;
let weightEntries = [];
let chartInstance = null;
let caloriesWeightInstance = null;
let caloriesWeight3Instance = null;
let activityProgressInstance = null;
let scoreChartInstance = null;
let progressActivity = 'trucht_km'; // aktywność wybrana w karcie "Postęp i cele"
let progressPeriod = 'month';       // widok historii: day | week | month | year
// Plan tygodniowy per aktywność: { [field]: { min, goal } } — synchronizowany z Firestore
// (dokument settings/activityPlans). Brak klucza = wartości domyślne z PROGRESS_ACTIVITIES.
let activityPlans = {};
let activityAcc = { trucht: 0, rower: 0, silownia: 0 };
let allHistoryEntries = null; // pełna historia — ładowana na żądanie
const appId = 'weight-tracker-cloud';
