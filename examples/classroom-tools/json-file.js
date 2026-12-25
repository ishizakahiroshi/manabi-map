// Shared by local editors. Each editor validates its full data before replacing its state.
const jsonFile = (() => {
  function setup({ format, read, load, maxBytes = 1500000 }) {
    const status = document.getElementById('status');
    const picker = document.getElementById('import');
    let revision = 0;
    document.addEventListener('input', () => { revision++; });
    document.addEventListener('submit', () => { revision++; });
    document.addEventListener('click', event => {
      if (event.target.closest('button')) revision++;
    });

    document.getElementById('export').addEventListener('click', () => {
      try {
        const payload = { ...read(), format, version: 1 };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const href = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = href;
        a.download = format + '.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(href), 1000);
        status.textContent = 'JSONを書き出しました。';
      } catch (error) {
        status.textContent = error.message;
      }
    });

    picker.addEventListener('change', async () => {
      const file = picker.files[0];
      if (!file) return;
      const current = ++revision;
      picker.value = '';
      try {
        if (file.size > maxBytes) throw Error('ファイルが大きすぎます。');
        let data;
        try {
          data = JSON.parse(await file.text());
        } catch {
          throw Error('JSONを読み取れませんでした。');
        }
        if (current !== revision) return;
        if (data?.format !== format || data.version !== 1) throw Error('この道具で保存したバージョン1のJSONを選んでください。');
        load(data);
        status.textContent = 'JSONを読み込みました。';
      } catch (error) {
        if (current === revision) status.textContent = error.message;
      }
    });
  }

  function string(value, limit, required = false) {
    if (typeof value !== 'string' || value.length > limit || (required && !value.trim())) {
      throw Error('文字数または入力内容を確認してください。');
    }
    return value;
  }

  return { setup, string };
})();
