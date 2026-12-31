import { registerOffline } from "./offline.js";
registerOffline(() => { document.getElementById("offline").textContent = "Saved on this device: it now opens without internet."; });
