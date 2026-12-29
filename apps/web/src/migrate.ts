// Proje eskiden Orke adındaydı. Tarayıcıdaki tercihler, onları okuyan modüllerden önce taşınır.
for (const key of ['theme', 'chat', 'project', 'collapsed']) {
  const old = localStorage.getItem(`orke-${key}`);
  if (old === null) continue;
  if (localStorage.getItem(`orca-${key}`) === null) localStorage.setItem(`orca-${key}`, old);
  localStorage.removeItem(`orke-${key}`);
}
