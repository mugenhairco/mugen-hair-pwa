// desktop_bounce.js — Efek pantulan (rubber-band) saat scroll mentok di
// APLIKASI DESKTOP Rivoir (Electron, folder desktop-app/). Windows/Linux
// tidak punya overscroll elastis bawaan seperti macOS/iOS, jadi disimulasikan
// di sini lewat event roda mouse/touchpad: begitu area yang discroll sudah
// mentok atas/bawah dan pengguna masih menggulir, area itu bergeser sedikit
// (makin berat makin jauh) lalu memantul kembali ke posisi semula.
//
// HANYA aktif kalau userAgent memuat "Electron/" -- browser biasa, PWA di HP
// dan macOS/iOS (yang sudah punya pantulan sendiri) TIDAK tersentuh. Tidak
// aktif juga kalau pengguna memilih "kurangi animasi" di sistem operasi.
const MugenDesktopBounce = (() => {
  const MAKS_PX = 64;        // geser maksimum
  const SKALA = 160;         // makin besar = makin "berat"
  const JEDA_LEPAS_MS = 110; // tidak ada roda selama ini => lepas & memantul
  const DURASI_PANTUL_MS = 520;

  function aktif() {
    try {
      if (!/Electron\//.test(navigator.userAgent || "")) return false;
      if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
      return true;
    } catch (e) { return false; }
  }

  function cariScroller(el) {
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      if (n === document.body) return null;
      const oy = getComputedStyle(n).overflowY;
      if ((oy === "auto" || oy === "scroll") && n.scrollHeight > n.clientHeight + 1) return n;
    }
    return null;
  }

  function init() {
    if (!aktif()) return;
    let el = null;        // area yang sedang memantul
    let mentah = 0;       // akumulasi dorongan (+ = melewati bawah, - = melewati atas)
    let timer = null;
    let gayaAsli = null;

    function geser() {
      const arah = mentah < 0 ? -1 : 1;
      const px = arah * MAKS_PX * (1 - Math.exp(-Math.abs(mentah) / SKALA));
      el.style.transition = "none";
      el.style.transform = `translate3d(0, ${(-px).toFixed(1)}px, 0)`;
    }

    function lepas() {
      timer = null;
      if (!el) return;
      const target = el;
      mentah = 0;
      el = null;
      target.style.transition = `transform ${DURASI_PANTUL_MS}ms cubic-bezier(0.22, 1.2, 0.36, 1)`;
      target.style.transform = "translate3d(0, 0, 0)";
      const selesai = () => {
        target.removeEventListener("transitionend", selesai);
        target.style.transition = gayaAsli ? gayaAsli.transition : "";
        target.style.transform = gayaAsli ? gayaAsli.transform : "";
      };
      target.addEventListener("transitionend", selesai);
      setTimeout(selesai, DURASI_PANTUL_MS + 80); // jaga-jaga transitionend tidak datang
    }

    document.addEventListener("wheel", (e) => {
      if (e.ctrlKey || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return; // zoom / gulir horizontal
      const sc = el || cariScroller(e.target);
      if (!sc) return;
      const maksTop = sc.scrollHeight - sc.clientHeight;
      const diAtas = sc.scrollTop <= 0;
      const diBawah = sc.scrollTop >= maksTop - 1;
      if (!el) {
        // mulai memantul hanya kalau mentok DAN dorongannya ke arah mentok
        if (!((diAtas && e.deltaY < 0) || (diBawah && e.deltaY > 0))) return;
        el = sc;
        gayaAsli = { transform: sc.style.transform, transition: sc.style.transition };
        mentah = 0;
      }
      mentah += e.deltaY;
      // dorongan berbalik arah melewati titik awal => selesai memantul
      if ((mentah < 0 && !diAtas) || (mentah > 0 && !diBawah)) { lepas(); return; }
      geser();
      clearTimeout(timer);
      timer = setTimeout(lepas, JEDA_LEPAS_MS);
    }, { passive: true, capture: true });
  }

  return { init, aktif };
})();

MugenDesktopBounce.init();
