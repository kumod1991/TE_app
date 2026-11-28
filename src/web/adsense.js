const PUBLISHER_ID = 'ca-pub-4063180365030716';

export function initializeAdSense() {
  // AdSense script is loaded statically through index.html.
  // Avoid injecting duplicate scripts.
  if (
    document.querySelector(
      'script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]'
    )
  ) {
    return;
  }

  const script = document.createElement('script');
  script.async = true;
  script.crossOrigin = 'anonymous';
  script.src =
    `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${PUBLISHER_ID}`;

  document.head.appendChild(script);
}