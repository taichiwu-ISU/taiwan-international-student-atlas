(() => {
  'use strict';

  const { $, catalog, element, button, makePicker, selectOptions } = window.studentSite;
  const { names, levels, languages, schools, languageYears, years } = window.departmentTrends;
  const records = window.departmentTrendYears;
  const controls = Object.fromEntries(['identity', 'level', 'language']
    .map(key => [key, $('department-' + key)]));
  const format = new Intl.NumberFormat('zh-TW');
  const signed = new Intl.NumberFormat('zh-TW', { signDisplay: 'exceptZero' });
  const percent = new Intl.NumberFormat('zh-TW', {
    style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 1
  });
  const collator = new Intl.Collator('zh-TW');
  const countries = Object.entries(catalog.countries).sort((a, b) => collator.compare(a[1], b[1]));
  const allCountries = [['TW', '臺灣'], ...countries];
  const schoolOptions = Object.entries(schools).map(([code, [name]]) => [code, name])
    .sort((a, b) => collator.compare(a[1], b[1]));
  const groups = [
    { key: 'local', label: '台灣生' },
    { key: 'overseas', label: '境外學位生' }
  ];
  const pageSize = 10;
  const pending = new Map();
  const programs = new Map();
  let country = '';
  let school = '';
  let program = '';
  let programOptions = [];
  let programStatus = '';
  let detailCountries = [];
  let detailPrograms = [];
  let detailAvailable = [];
  let detailTotals = [];
  let detailPage = 1;
  let refreshId = 0;
  const updateCountry = makePicker('department-country-picker', 'department-country-label', '所有來源地', value => {
    country = value;
    refresh();
  });
  const updateSchool = makePicker('department-school-picker', 'department-school-label', '搜尋學校', value => {
    school = value;
    program = '';
    refresh();
  }, { allowEmpty: false });
  const updateProgram = makePicker('department-program-picker', 'department-program-label', '搜尋科系', value => {
    program = value;
    renderProgramPicker();
  }, { allowEmpty: false });

  function renderProgramPicker() {
    updateSchool(school, schoolOptions);
    $('department-program-field').hidden = !programOptions.length;
    updateProgram(program, programOptions);
    const duplicate = programs.has(school + ':' + program);
    $('department-compare-status').textContent = duplicate ? '這個科系已加入比較。' : programStatus;
    $('department-add-program').disabled = !programOptions.length || !program || duplicate;
  }

  function renderPrograms() {
    $('department-programs').replaceChildren(...[...programs].map(([key, item]) => {
      const chip = element('div', 'department-program');
      const remove = button('移除', () => {
        programs.delete(key);
        renderPrograms();
        $('department-school-picker').querySelector('summary').focus();
        refresh();
      });
      remove.setAttribute('aria-label', '移除 ' + item.label);
      chip.append(element('span', '', item.label), remove);
      return chip;
    }));
    renderProgramPicker();
  }
  renderProgramPicker();

  selectOptions(controls.identity, [
    ['', '全部學生'], ['local', '台灣生'], ['overseas', '全部境外學位生'],
    ...catalog.identities.slice(0, 3).map((name, index) => [String(index), name])
  ], '');
  selectOptions(controls.level, [
    ['', '所有學制'], ...levels.map((name, index) => [String(index), name])
  ], '');
  selectOptions(controls.language, [
    ['', '所有授課語言'], ...languages.map((name, index) => [String(index), '全' + name + '授課'])
  ], '');

  function loadYear(year) {
    if (records[year]) return Promise.resolve(records[year]);
    if (pending.has(year)) return pending.get(year);
    const task = new Promise((resolve, reject) => {
      const script = element('script');
      script.src = './data/department-' + year + '.js?v=4';
      script.onload = () => {
        script.remove();
        if (records[year]) resolve(records[year]);
        else reject(new Error('Department data missing for ' + year));
      };
      script.onerror = () => {
        script.remove();
        reject(new Error('Department data failed to load for ' + year));
      };
      document.head.append(script);
    }).finally(() => pending.delete(year));
    pending.set(year, task);
    return task;
  }

  function optionalIndex(value) {
    return value === '' ? null : Number(value);
  }

  function query() {
    const identity = controls.identity.value;
    const eligible = identity === 'local' ? allCountries.slice(0, 1) : identity ? countries : allCountries;
    if (!eligible.some(([code]) => country === code)) country = '';
    updateCountry(country, eligible);

    return {
      programs: new Map(programs),
      country,
      local: (!identity || identity === 'local') && (!country || country === 'TW'),
      overseas: identity !== 'local' && country !== 'TW',
      identity: optionalIndex(['local', 'overseas'].includes(identity) ? '' : identity),
      level: optionalIndex(controls.level.value),
      language: optionalIndex(controls.language.value)
    };
  }

  function matchYear(year, filters, matchProgram, collectDetails = true) {
    const result = { year, rows: [], local: null, overseas: null, partial: false, available: true };
    if (filters.language !== null && !languageYears.includes(year)) {
      result.available = false;
      return result;
    }
    const matches = (name, level, schoolCode) => {
      if (filters.level !== null && filters.level !== level) return false;
      return matchProgram ? matchProgram(name, schoolCode) : filters.programs.has(schoolCode + ':' + name);
    };
    const data = records[year];
    if (filters.overseas) {
      result.overseas = 0;
      for (const [name, level, identity, origin, language, schoolCode, count] of data.overseas) {
        if (filters.identity !== null && filters.identity !== identity) continue;
        if (filters.country && filters.country !== origin) continue;
        if (filters.language !== null && filters.language !== language) continue;
        if (!matches(name, level, schoolCode)) continue;
        result.overseas += count;
        if (collectDetails) result.rows.push([name, origin, schoolCode, count]);
      }
    }
    if (filters.local) {
      result.local = 0;
      const addLocal = (name, schoolCode, count) => {
        result.local += count;
        if (count && collectDetails) result.rows.push([name, 'TW', schoolCode, count]);
      };
      if (filters.language === null) {
        for (const [name, level, valid, schoolCode, count] of data.local) {
          if (!matches(name, level, schoolCode)) continue;
          if (valid) addLocal(name, schoolCode, count);
          else {
            result.partial = true;
            if (collectDetails) result.rows.push([name, 'TW', schoolCode, null]);
          }
        }
      } else {
        for (const [name, level, language, schoolCode, count] of data.languageTotals) {
          if (language === filters.language && matches(name, level, schoolCode)) addLocal(name, schoolCode, count);
        }
      }
    }
    return result;
  }

  function updateProgramOptions(filters) {
    const found = new Set();
    const sameSchool = (_, code) => code === school;
    for (const year of years) {
      for (const [name, , , count] of matchYear(year, filters, sameSchool).rows) {
        if (count > 0) found.add(name);
      }
    }
    programOptions = [...found].map(id => [String(id), names[id]]).sort((a, b) => collator.compare(a[1], b[1]));
    if (!found.has(Number(program))) program = '';
    programStatus = found.size
      ? format.format(found.size) + ' 個科系在歷年資料中符合目前條件。'
      : '這所學校沒有符合目前條件的科系。';
    renderProgramPicker();
  }

  function display(row, key) {
    if (row[key] === null) return '未公布';
    if (key === 'local' && row.partial) return row.local ? '≥ ' + format.format(row.local) : '資料不足';
    return format.format(row[key]);
  }

  function change(current, previous, key) {
    if (!previous || current[key] === null || previous[key] === null ||
        (key === 'local' && (current.partial || previous.partial))) return '—';
    const difference = current[key] - previous[key];
    return signed.format(difference) + ' 人' + (previous[key] ? '（' + percent.format(difference / previous[key]) + '）' : '');
  }

  function metrics(current, previous, visible, compared) {
    $('department-metrics').replaceChildren(...visible.map(({ key, label }) => {
      const metric = element('div', 'metric department-' + key);
      metric.append(
        element('span', 'metric-label', current.year + ' 學年度 · ' + label + (compared ? '合計' : '')),
        element('strong', 'metric-value', display(current, key)),
        element('span', 'metric-foot', '較上學年度 ' + change(current, previous, key))
      );
      return metric;
    }));
  }

  function renderCharts(charts, visible) {
    let max = 1;
    for (const { trend } of charts) {
      for (const row of trend) max = Math.max(max, row.local ?? 0, row.overseas ?? 0);
    }
    const magnitude = 10 ** Math.floor(Math.log10(max));
    const step = Math.max(1, magnitude / 2);
    const top = Math.max(4, Math.ceil(max / step) * step);
    $('department-legend').replaceChildren(...visible.map(({ key, label }) =>
      element('span', 'department-marker department-' + key, label)));
    const target = $('department-chart');
    target.classList.toggle('department-chart-grid', charts.length > 1);
    target.replaceChildren(...charts.map(({ label, trend }) => chart(trend, visible, top, label)));
  }

  function chart(trend, visible, top, label) {
    const plot = element('div', 'compare-trend-plot department-plot');
    const scale = element('div', 'compare-scale');
    for (let index = 0; index <= 4; index++) scale.append(element('span', '', format.format(Math.round(top * (1 - index / 4)))));
    plot.append(scale);
    const yearsGroup = element('div', 'compare-trend-groups');
    const descriptions = [];
    for (const row of trend) {
      const group = element('div', 'compare-trend-group');
      const bars = element('div', 'compare-bars');
      for (const { key, label: seriesLabel } of visible) {
        const count = row[key];
        const bar = element('div', 'compare-bar department-' + key);
        bar.title = row.year + ' 學年度，' + seriesLabel + ' ' + display(row, key);
        descriptions.push(bar.title);
        if (count) {
          bar.style.height = Math.max(1, count / top * 100) + '%';
          if (key === 'local' && row.partial) bar.classList.add('department-partial');
        } else {
          bar.classList.add('department-unavailable');
          bar.textContent = count === 0 && !(key === 'local' && row.partial) ? '0' : '—';
        }
        bars.append(bar);
      }
      group.append(bars, element('span', 'compare-year-label', row.year));
      yearsGroup.append(group);
    }
    plot.append(yearsGroup);
    plot.setAttribute('role', 'img');
    plot.setAttribute('aria-label', (label || '歷年在學人數') + '。' + descriptions.join('。'));
    const panel = element('div', 'department-chart-panel');
    if (label) panel.append(element('h3', '', label));
    panel.append(plot);
    return panel;
  }

  function renderDetailPage() {
    const start = (detailPage - 1) * pageSize;
    const end = Math.min(start + pageSize, detailCountries.length);
    const table = element('table', 'department-matrix');
    table.style.setProperty('--year-count', years.length);
    const columns = element('colgroup');
    columns.append(element('col', 'department-origin-col'), element('col', 'department-program-col'));
    for (const year of years) columns.append(element('col'));
    table.append(columns);

    const header = table.createTHead().insertRow();
    for (const [label, className] of [
      ['國籍／來源地', 'department-origin-cell'], ['比較科系', 'department-program-cell'],
      ...years.map(year => [year + ' 學年度', 'numeric'])
    ]) {
      const heading = element('th', className, label);
      heading.scope = 'col';
      header.append(heading);
    }
    const totalRow = table.createTBody().insertRow();
    totalRow.className = 'department-matrix-total';
    const totalLabel = element('th', 'department-matrix-total-label', '所選科系合計');
    totalLabel.colSpan = 2;
    totalLabel.scope = 'row';
    totalRow.append(totalLabel, ...detailTotals.map(count => element('td', 'numeric', count)));

    for (const group of detailCountries.slice(start, end)) {
      const body = table.createTBody();
      const origin = element('th', 'department-origin-cell', group.name);
      origin.scope = 'rowgroup';
      origin.rowSpan = detailPrograms.length;
      const highlights = detailAvailable.map((available, index) => {
        let highest = 0;
        let winner = null;
        if (!available || detailPrograms.length < 2) return winner;
        for (const [key] of detailPrograms) {
          const cell = group.programs.get(key)?.[index];
          if (cell?.partial) return null;
          const count = cell?.count ?? 0;
          if (count === highest) winner = null;
          if (count > highest) {
            highest = count;
            winner = key;
          }
        }
        return winner;
      });
      for (const [index, [key, { schoolName, departmentName }]] of detailPrograms.entries()) {
        const row = body.insertRow();
        if (index === 0) row.append(origin);
        const heading = element('th', 'department-program-cell');
        heading.scope = 'row';
        heading.append(element('span', 'department-matrix-school', schoolName),
          element('span', 'department-matrix-program', departmentName));
        row.append(heading);
        row.append(...detailAvailable.map((available, yearIndex) => {
          const value = group.programs.get(key)?.[yearIndex];
          const label = detailCount(value?.count ?? 0, value?.partial, available);
          const cell = element('td', 'numeric', label);
          if (highlights[yearIndex] === key) {
            cell.classList.add('department-matrix-highest');
            cell.setAttribute('aria-label', label + ' 人，同國籍此年度最多');
          }
          return cell;
        }));
      }
    }
    $('department-table').replaceChildren(table);
    $('department-pagination').hidden = detailCountries.length <= pageSize;
    $('department-page-status').textContent = '第 ' + format.format(start + 1) + '–' + format.format(end) + ' 個國籍／來源地';
    $('department-previous').disabled = detailPage === 1;
    $('department-next').disabled = end === detailCountries.length;
  }

  function detailCount(count, partial, available) {
    if (!available || (partial && !count)) return '—';
    return (partial ? '≥ ' : '') + format.format(count);
  }

  function showDetails(trend, selectedPrograms) {
    const countries = new Map();
    for (const [index, { rows }] of trend.entries()) {
      for (const [name, origin, schoolCode, enrolled] of rows) {
        const group = countries.get(origin) ?? {
          name: origin === 'TW' ? '臺灣' : catalog.countries[origin] ?? origin, programs: new Map(), sum: 0
        };
        const key = schoolCode + ':' + name;
        const counts = group.programs.get(key) ?? [];
        const cell = counts[index] ?? { count: 0, partial: false };
        cell.count += enrolled ?? 0;
        cell.partial ||= enrolled === null;
        counts[index] = cell;
        group.sum += enrolled ?? 0;
        group.programs.set(key, counts);
        countries.set(origin, group);
      }
    }
    detailCountries = [...countries.values()].sort((a, b) => b.sum - a.sum || collator.compare(a.name, b.name));
    detailPrograms = [...selectedPrograms];
    detailAvailable = trend.map(row => row.available);
    detailTotals = trend.map(({ local, overseas, partial, available }) =>
      detailCount((local ?? 0) + (overseas ?? 0), partial, available));
    detailPage = 1;
    $('department-detail-total').textContent = format.format(countries.size) + ' 個國籍／來源地 · 單位：人';
    $('department-detail-empty').hidden = Boolean(detailCountries.length);
    $('department-detail-empty').textContent = '沒有符合目前條件的國籍明細。';
    const notes = [];
    if (detailPrograms.length > 1) notes.push('藍底標示同國籍、同年度中人數最多的科系。並列或資料不足時不標示。');
    if (trend.some(row => !row.available || row.partial)) notes.push('0 表示沒有符合的紀錄。— 表示未公布或資料不足。≥ 表示僅列可比對的人數。');
    $('department-detail-note').textContent = notes.join(' ');
    renderDetailPage();
  }

  async function refresh() {
    const id = ++refreshId;
    const filters = query();
    const results = $('department-results');
    const status = $('department-status');
    $('department-error').hidden = true;
    results.hidden = true;
    $('department-reset-language').hidden = filters.language === null;
    $('department-method').textContent = filters.language === null
      ? (filters.local ? '台灣生人數依在學總數扣除境外學位生估算。斜線與 ≥ 表示僅列出可比對的人數。' : '')
      : '授課語言涵蓋 107–113 學年度，只列入可比對到授課語言的明細。0 表示沒有符合的紀錄。';
    const hasComparison = filters.programs.size > 0;
    const prompt = '選擇學校與科系並加入比較，即可查看趨勢與明細。';
    status.textContent = hasComparison ? '載入歷年人數中…' : prompt;
    results.setAttribute('aria-busy', String(hasComparison));
    if (school) {
      programOptions = [];
      programStatus = '載入符合條件的科系中…';
      renderProgramPicker();
    }
    if (!school && !hasComparison) return;
    try {
      await Promise.all(years.map(loadYear));
      if (id !== refreshId) return;
      if (school) updateProgramOptions(filters);
      if (!hasComparison) return;
      const trend = years.map(year => matchYear(year, filters));
      const visible = groups.filter(({ key }) => filters[key]);
      const latest = trend.findLastIndex(row => row.available);
      metrics(trend[latest], trend[latest - 1], visible, filters.programs.size > 1);
      const charts = [...filters.programs].map(([key, { label }]) => {
        const sameProgram = (name, code) => code + ':' + name === key;
        return { label, trend: years.map(year => matchYear(year, filters, sameProgram, false)) };
      });
      renderCharts(charts, visible);
      showDetails(trend, filters.programs);
      status.textContent = filters.programs.size > 1
        ? '比較 ' + filters.programs.size + ' 個科系 · 圖表使用相同刻度' : '已選擇 1 個科系';
      results.hidden = false;
    } catch {
      if (id !== refreshId) return;
      status.textContent = '';
      if (school) {
        programStatus = '科系清單載入失敗。';
        renderProgramPicker();
      }
      $('department-error').hidden = false;
    } finally {
      if (id === refreshId) results.setAttribute('aria-busy', 'false');
    }
  }

  for (const select of Object.values(controls)) {
    select.addEventListener('change', refresh);
  }
  $('department-add-program').addEventListener('click', () => {
    const key = school + ':' + program;
    const schoolName = schools[school][0];
    const departmentName = names[Number(program)];
    programs.set(key, { schoolName, departmentName, label: schoolName + ' · ' + departmentName });
    program = '';
    renderPrograms();
    $('department-school-picker').querySelector('summary').focus();
    refresh();
  });
  $('department-previous').addEventListener('click', () => {
    detailPage--;
    renderDetailPage();
  });
  $('department-next').addEventListener('click', () => {
    detailPage++;
    renderDetailPage();
  });
  $('department-retry').addEventListener('click', refresh);
  $('department-reset-language').addEventListener('click', () => {
    controls.language.value = '';
    controls.language.focus();
    refresh();
  });
  refresh();
})();
