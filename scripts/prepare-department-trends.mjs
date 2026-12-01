import { readFileSync, writeFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { csvRows } from './csv.mjs';

const output = new URL('../docs/data/', import.meta.url);
const source = { window: {} };
const load = file => runInNewContext(readFileSync(new URL(file, output), 'utf8'), source);
load('catalog.js');
const { studentCatalog: catalog, studentYears } = source.window;

const levels = ['學士', '二技', '碩士', '博士', '五專', '二專', '學士後第二專長', '七年制', '其他／未列學制'];
const totalLevels = new Map(Object.entries({
  'B 學士': 0, 'B 四技': 0, 'C 二技': 1, 'C 二年制': 1, 'M 碩士': 2,
  'D 博士': 3, '5 五專': 4, '2 二專': 5, 'X 4+X': 6, '5 七年': 7
}));
const overseasLevels = new Map(Object.entries({
  '學士(四年)': 0, '學士班(含四技)': 0, '學士(二年)': 1, '二年制大學(二技)': 1,
  '碩士': 2, '碩士班': 2, '博士': 3, '博士班': 3, '五專': 4, '二專': 5,
  '4+X': 6, '學士後第二專長學士班(4+X)': 6, '未列學制': 8, '附設進院': 8
}));
const legacyPrefix = /^(?:D|DN|DY|N|NN|PN)_/;
const normalize = name => name.normalize('NFKC').trim().replaceAll('台', '臺').replace(/\s+/g, '');
const campusSuffix = /\s*[(（][^()（）]+校區(?:\s*[/／、]\s*[^()（）]+校區)*[)）]$/;
const departmentName = name => name.trim().replace(legacyPrefix, '').replace(campusSuffix, '');
const internationalCohort = /_國際專修部$/;
const programKey = (school, code) => school.padStart(4, '0') + ':' + code.padStart(8, '0');
const data = Object.fromEntries(catalog.years.map(year => [year, new Map()]));
const names = [];
const nameIds = new Map();
const schoolDepartments = new Map();

function departmentId(name) {
  const key = normalize(name);
  if (!nameIds.has(key)) {
    nameIds.set(key, names.length);
    names.push(name);
  }
  return nameIds.get(key);
}

function addSchoolDepartment(school, name) {
  const departments = schoolDepartments.get(school) ?? new Set();
  departments.add(name);
  schoolDepartments.set(school, departments);
}

function records(file) {
  const rows = csvRows(readFileSync(file, 'utf8'));
  const headers = rows.next().value;
  return (function* () {
    for (const row of rows) {
      if (row.length !== headers.length) throw new Error('Invalid column count in ' + file);
      yield Object.fromEntries(headers.map((key, index) => [key, row[index]]));
    }
  })();
}

function count(value) {
  if (!/^\d+(,\d{3})*$/.test(value)) throw new Error('Invalid student count ' + value);
  return Number(value.replaceAll(',', ''));
}

function university15Class(schedule, level) {
  switch (level) {
    case 0: case 1: case 6: return schedule === 'D 日' ? '學士班(日間)' : '學士班(進修)';
    case 2: return schedule === 'D 日' ? '碩士班(日間)' : '碩士在職專班';
    case 3: return '博士班';
    case 4: return '五專';
    case 5: return schedule === 'D 日' ? '二專(日間)' : '二專(進修)';
    default: return '';
  }
}

const [languageFile, ...totalFiles] = process.argv.slice(2);
if (!languageFile || !totalFiles.length) throw new Error('Provide 校15 CSV followed by each 9622 CSV.');
for (const file of totalFiles) {
  for (const row of records(file)) {
    const groups = data[row['學年度']];
    if (!groups) continue;
    const key = programKey(row['學校代碼'], row['科系代碼']);
    const group = groups.get(key) ?? new Map();
    const name = departmentId(departmentName(row['科系名稱']));
    const school = row['學校代碼'].padStart(4, '0');
    addSchoolDepartment(school, name);
    catalog.schools[school] ??= row['學校名稱'];
    const level = totalLevels.get(row['等級別']);
    if (level == null) throw new Error('Unknown 9622 level ' + row['等級別']);
    const cellKey = name + ':' + level;
    const cell = group.get(cellKey) ?? { name, level, total: 0, foreign: 0, valid: true, classes: new Set() };
    // The 113+ source includes Mandarin preparatory students in the grand total.
    const prep = count(row['華語先修生男生'] ?? '0') + count(row['華語先修生女生'] ?? '0');
    const enrolled = count(row['總計']) - prep;
    if (enrolled < 0) throw new Error('Preparatory enrollment exceeds total');
    cell.total += enrolled;
    cell.classes.add(university15Class(row['日間∕進修別'], level));
    group.set(cellKey, cell);
    groups.set(key, group);
  }
}

const languages = [];
const languageYears = new Set();
const languagePrograms = new Map();
// The education ministry's 校15 CSV includes a direct count of local students.
function addLanguages(file) {
  for (const row of records(file)) {
    const [year, , , school, , code, title, rawClass, language, local] = Object.values(row);
    if (!Object.hasOwn(data, year)) throw new Error('Unexpected 校15 year ' + year);
    languageYears.add(year);
    if (!languages.includes(language)) languages.push(language);
    const program = programKey(school, code);
    const name = departmentId(departmentName(title));
    const key = [year, program, name].join(':');
    const classes = languagePrograms.get(key) ?? new Map();
    const className = normalize(rawClass);
    const cell = classes.get(className) ?? new Map();
    const languageIndex = languages.indexOf(language);
    cell.set(languageIndex, (cell.get(languageIndex) ?? 0) + count(local));
    classes.set(className, cell);
    languagePrograms.set(key, classes);
  }
}
if (languageFile !== '-') addLanguages(languageFile);

function languageIndex(year, key, name, level, rawName) {
  const classes = languagePrograms.get([year, key, name].join(':'));
  if (!classes) return -1;
  const matching = data[year].get(key)?.get(name + ':' + level);
  const prefix = rawName.match(legacyPrefix)?.[0];
  let classNames = [...matching?.classes ?? []];
  if (prefix) {
    const schedule = /^(D|DN|DY)_$/.test(prefix) ? 'D 日' : 'N 修';
    classNames = [university15Class(schedule, level)];
  }
  if (level === 3 && !classNames.length) classNames = ['博士班'];
  if (!classNames.length) return -1;
  const matchingLanguages = classNames.map(className => classes.get(normalize(className)));
  const first = matchingLanguages[0];
  if (first?.size !== 1) return -1;
  const [language] = first.keys();
  return matchingLanguages.every(entry => entry?.size === 1 && entry.has(language)) ? language : -1;
}

const results = {};
for (const year of catalog.years) {
  load(year + '.js');
  const { students, schoolNames } = studentYears[year];
  const groups = data[year];
  const local = new Map();
  const overseas = new Map();
  const languageTotals = new Map();
  const languageLevels = new Map();
  const add = (store, fields, value) => {
    const key = JSON.stringify(fields);
    store.set(key, (store.get(key) ?? 0) + value);
  };
  for (const [school, country, , department, levelIndex, identity, enrolled] of students) {
    if (department < 0 || identity > 2) continue;
    const [code, rawName] = catalog.departments[department].split('|');
    const name = departmentId(departmentName(rawName));
    addSchoolDepartment(school, name);
    const levelLabel = catalog.levels[levelIndex];
    const level = overseasLevels.get(levelLabel);
    if (level == null) throw new Error('Unknown 6289 level ' + levelLabel);
    const key = programKey(school, code);
    const group = groups.get(key);
    const matched = group?.get(name + ':' + level);
    if (matched) matched.foreign += enrolled;
    else if (group) {
      // The same code can cover several titles. A mismatch of title or level
      // leaves any plausible domestic subtraction uncertain.
      const candidates = [...group.values()];
      const sameName = candidates.filter(cell => cell.name === name);
      const sameLevel = candidates.filter(cell => cell.level === level);
      for (const cell of (sameName.length ? sameName : sameLevel.length ? sameLevel : candidates)) cell.valid = false;
    }
    add(overseas, [name, level, identity, country, languageIndex(year, key, name, level, rawName), school], enrolled);
  }
  for (const [key, groupsByLevel] of groups) {
    const [school] = key.split(':');
    for (const cell of groupsByLevel.values()) {
      const { name, level, total, foreign, valid, classes } = cell;
      // Programs explicitly reported as 國際專修部 admit overseas students only.
      // Their two source counts may differ in how they include preparatory students.
      const overseasOnly = internationalCohort.test(names[name]);
      const comparable = overseasOnly || (valid && foreign <= total);
      add(local, [name, level, comparable, school], overseasOnly ? 0 : comparable ? total - foreign : 1);
      for (const className of classes) {
        const classKey = [key, name, normalize(className)].join(':');
        const values = languageLevels.get(classKey) ?? new Set();
        values.add(level);
        languageLevels.set(classKey, values);
      }
    }
  }
  const singleClassLevels = new Map([
    ['碩士班(日間)', 2], ['碩士在職專班', 2], ['博士班', 3], ['五專', 4], ['二專(日間)', 5], ['二專(進修)', 5]
  ]);
  for (const [key, classes] of languagePrograms) {
    const [reportYear, school, code, name] = key.split(':');
    if (reportYear !== year) continue;
    for (const [className, entries] of classes) {
      const matchingLevels = languageLevels.get([school, code, name, className].join(':'));
      const level = matchingLevels?.size === 1 ? [...matchingLevels][0] : singleClassLevels.get(className) ?? -1;
      for (const [language, localCount] of entries) {
        add(languageTotals, [Number(name), level, language, school], localCount);
        addSchoolDepartment(school, Number(name));
      }
    }
  }
  const unpack = map => [...map].map(([key, n]) => [...JSON.parse(key), n]);
  results[year] = { local: unpack(local), overseas: unpack(overseas), languageTotals: unpack(languageTotals), schoolNames };
  console.log(year, 'local', local.size, 'overseas', overseas.size, 'language', languageTotals.size);
}

const schools = Object.fromEntries([...schoolDepartments].map(([school, ids]) =>
  [school, [catalog.schools[school] ?? school, [...ids]]]));
writeFileSync(new URL('department-trends.js', output), 'window.departmentTrends=' + JSON.stringify({
  names, levels, languages, schools, languageYears: [...languageYears].sort(), years: catalog.years
}) + ';window.departmentTrendYears={};\n');
for (const [year, rows] of Object.entries(results)) {
  writeFileSync(new URL('department-' + year + '.js', output),
    'window.departmentTrendYears[' + JSON.stringify(year) + ']=' + JSON.stringify(rows) + ';\n');
}
