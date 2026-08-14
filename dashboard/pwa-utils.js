// ========================================
// Mobile Drawer Toggle & Install Banner Logic
// ========================================
document.addEventListener("DOMContentLoaded", function() {
    // Hamburger menu toggle
    const hamburger = document.getElementById("hamburgerBtn");
    const drawer = document.getElementById("mobileDrawer");
    const overlay = document.getElementById("drawerOverlay");

    function openDrawer() {
        hamburger.classList.add("active");
        hamburger.setAttribute("aria-expanded", "true");
        drawer.classList.add("open");
        overlay.classList.add("open");
        document.body.classList.add("drawer-open");
    }

    function closeDrawer() {
        hamburger.classList.remove("active");
        hamburger.setAttribute("aria-expanded", "false");
        drawer.classList.remove("open");
        overlay.classList.remove("open");
        document.body.classList.remove("drawer-open");
    }

    if (hamburger && drawer) {
        hamburger.addEventListener("click", function() {
            drawer.classList.contains("open") ? closeDrawer() : openDrawer();
        });
    }
    if (overlay) {
        overlay.addEventListener("click", closeDrawer);
    }

    // Close drawer when clicking nav items on mobile
    document.querySelectorAll(".mobile-drawer .nav-item[data-page]").forEach(function(item) {
        item.addEventListener("click", function() {
            if (window.innerWidth <= 1024) closeDrawer();
        });
    });

    // Bottom nav page switching — sync with main nav
    document.querySelectorAll(".bottom-nav-item[data-page]").forEach(function(item) {
        item.addEventListener("click", function() {
            var page = item.dataset.page;
            document.querySelectorAll(".bottom-nav-item").forEach(function(n) { n.classList.remove("active"); });
            item.classList.add("active");
            document.querySelectorAll(".nav-item[data-page]").forEach(function(n) { n.classList.toggle("active", n.dataset.page === page); });
            document.querySelectorAll(".page").forEach(function(p) { p.classList.remove("active-page"); });
            var target = document.getElementById(page);
            if (target) target.classList.add("active-page");
        });
    });

    // Sync desktop nav with bottom nav
    document.querySelectorAll(".nav-item[data-page]").forEach(function(item) {
        item.addEventListener("click", function() {
            var page = item.dataset.page;
            document.querySelectorAll(".bottom-nav-item[data-page]").forEach(function(b) {
                b.classList.toggle("active", b.dataset.page === page);
            });
        });
    });

    // Install Banner logic
    var deferredPrompt = null;
    var installBanner = document.getElementById("installBanner");
    var installIosGuide = document.getElementById("installIosGuide");
    var installBtn = document.getElementById("installBtn");
    var dismissInstall = document.getElementById("dismissInstall");
    var iosClose = document.getElementById("installIosClose");

    if (!window.matchMedia("(display-mode: standalone)").matches) {
        window.addEventListener("beforeinstallprompt", function(e) {
            e.preventDefault();
            deferredPrompt = e;
            if (installBanner) installBanner.classList.add("visible");
        });

        // Detect iOS Safari (no beforeinstallprompt, show iOS guide)
        var isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
        var isStandalone = window.matchMedia("(display-mode: standalone)").matches ||
                           window.navigator.standalone === true;
        if (isIOS && !isStandalone) {
            setTimeout(function() {
                if (installIosGuide) installIosGuide.style.display = "block";
            }, 2000);
        }
    }

    if (installBtn) {
        installBtn.addEventListener("click", function() {
            if (deferredPrompt) {
                deferredPrompt.prompt();
                deferredPrompt.userChoice.then(function(result) {
                    if (result.outcome === "accepted") {
                        installBanner.classList.remove("visible");
                    }
                    deferredPrompt = null;
                });
            } else {
                installBanner.classList.remove("visible");
            }
        });
    }

    if (dismissInstall) {
        dismissInstall.addEventListener("click", function() {
            installBanner.classList.remove("visible");
            localStorage.setItem("install_dismissed", "true");
        });
    }

    if (iosClose) {
        iosClose.addEventListener("click", function() {
            if (installIosGuide) installIosGuide.style.display = "none";
        });
    }

    // Check if user dismissed install banner
    if (localStorage.getItem("install_dismissed") === "true") {
        if (installBanner) installBanner.classList.remove("visible");
    }
});
