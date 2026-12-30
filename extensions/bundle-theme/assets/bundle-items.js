// Sincroniza los selectores de cada producto del bundle con la variante
// del producto bundle que se agrega al carrito.
(function () {
  function init(root) {
    if (root.dataset.bundleReady) return;
    root.dataset.bundleReady = "1";

    var data = root.querySelector("[data-bundle-variants]");
    if (!data) return;
    var variants = JSON.parse(data.textContent);
    var selects = root.querySelectorAll("select[data-option-position]");
    // Productos con elección por unidad (p. ej. 4 barras de sabores distintos).
    var mixes = Array.prototype.map.call(
      root.querySelectorAll("[data-mix-position]"),
      function (el) {
        return {
          position: Number(el.dataset.mixPosition),
          names: JSON.parse(el.querySelector("[data-mix-names]").textContent),
          selects: el.querySelectorAll("select[data-unit-select]"),
        };
      }
    );
    if (!selects.length && !mixes.length) return;

    // Mismo formato que la app: "Chocolate x2 + Vainilla".
    function mixName(mix) {
      var counts = mix.names.map(function () { return 0; });
      mix.selects.forEach(function (s) { counts[Number(s.value)]++; });
      return mix.names
        .map(function (name, i) {
          return counts[i] > 1 ? name + " x" + counts[i] : counts[i] ? name : "";
        })
        .filter(Boolean)
        .join(" + ");
    }

    // Al cargar, reflejar en los selectores la variante de la URL.
    function fillMix(mix, value) {
      if (!value) return;
      var picks = [];
      value.split(" + ").forEach(function (part) {
        var m = part.match(/^(.*) x(\d+)$/);
        var name = part, qty = 1;
        if (m && mix.names.indexOf(part) === -1) { name = m[1]; qty = Number(m[2]); }
        var index = mix.names.indexOf(name);
        for (var k = 0; k < qty && index !== -1; k++) picks.push(index);
      });
      if (picks.length !== mix.selects.length) return;
      // Si algún sabor de esa variante está oculto (agotado), no aplicarla.
      var ok = Array.prototype.every.call(mix.selects, function (s, i) {
        return !!s.querySelector('option[value="' + picks[i] + '"]');
      });
      if (!ok) return;
      mix.selects.forEach(function (s, i) { s.value = String(picks[i]); });
    }
    // Opciones normales: ocultar los valores sin ninguna variante disponible.
    selects.forEach(function (s) {
      var position = Number(s.dataset.optionPosition);
      Array.prototype.slice.call(s.options).forEach(function (o) {
        var available = variants.some(function (v) {
          return v.available && v.options[position] === o.value;
        });
        if (!available && s.options.length > 1) o.remove();
      });
    });

    var initialId = new URLSearchParams(window.location.search).get("variant");
    var initial = variants.find(function (v) { return String(v.id) === initialId && v.available; }) ||
      variants.find(function (v) { return v.available; }) || variants[0];
    if (initial) mixes.forEach(function (mix) { fillMix(mix, initial.options[mix.position]); });

    var anyAvailable = variants.some(function (v) { return v.available; });
    var scope = root.closest(".shopify-section") || document;
    var unavailable = root.querySelector("[data-bundle-unavailable]");

    function selectedVariant() {
      var values = [];
      selects.forEach(function (s) {
        values[Number(s.dataset.optionPosition)] = s.value;
      });
      mixes.forEach(function (mix) {
        values[mix.position] = mixName(mix);
      });
      return variants.find(function (v) {
        return values.every(function (value, i) {
          return value === undefined || v.options[i] === value;
        });
      });
    }

    function apply() {
      var variant = selectedVariant();
      if (!variant) return;

      // Variante que agrega el formulario del tema.
      scope
        .querySelectorAll('form[action*="/cart/add"] [name="id"]')
        .forEach(function (input) {
          input.value = variant.id;
          input.dispatchEvent(new Event("change", { bubbles: true }));
        });

      scope
        .querySelectorAll(
          'form[action*="/cart/add"] [type="submit"], form[action*="/cart/add"] [name="add"]'
        )
        .forEach(function (button) {
          button.disabled = !variant.available;
        });

      // Si no hay ninguna variante disponible (bundle agotado o marcado como
      // no disponible) no se invita a "elegir otra opción".
      if (unavailable) unavailable.hidden = variant.available || !anyAvailable;

      try {
        var url = new URL(window.location.href);
        url.searchParams.set("variant", variant.id);
        window.history.replaceState(window.history.state, "", url.toString());
      } catch (e) {}
    }

    selects.forEach(function (s) {
      s.addEventListener("change", apply);
    });
    mixes.forEach(function (mix) {
      mix.selects.forEach(function (s) { s.addEventListener("change", apply); });
    });
    apply();
  }

  function initAll(container) {
    (container || document).querySelectorAll("[data-bundle-items]").forEach(init);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { initAll(); });
  } else {
    initAll();
  }
  document.addEventListener("shopify:section:load", function (e) {
    initAll(e.target);
  });
})();
