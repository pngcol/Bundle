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
    if (!selects.length) return;

    var scope = root.closest(".shopify-section") || document;
    var unavailable = root.querySelector("[data-bundle-unavailable]");

    function selectedVariant() {
      var values = [];
      selects.forEach(function (s) {
        values[Number(s.dataset.optionPosition)] = s.value;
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

      if (unavailable) unavailable.hidden = variant.available;

      try {
        var url = new URL(window.location.href);
        url.searchParams.set("variant", variant.id);
        window.history.replaceState(window.history.state, "", url.toString());
      } catch (e) {}
    }

    selects.forEach(function (s) {
      s.addEventListener("change", apply);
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
