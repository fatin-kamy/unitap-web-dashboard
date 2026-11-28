import { auth } from "../firebase/firebase.js";
import { signOut } from "firebase/auth";

const logoutBtn = document.getElementById("logoutBtn");

logoutBtn.addEventListener("click", async () => {
    try {
        await signOut(auth);
        window.location.href = "/src/pages/login.html";
    } catch (error) {
        alert(error.message);
    }
});