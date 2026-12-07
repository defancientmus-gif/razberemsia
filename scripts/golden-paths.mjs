#!/usr/bin/env node
// ЗОЛОТОЙ ЩИТ — регресс-защита пяти путей, ради которых «Разберёмся» существует.
// Условие продажи (Женя 25.08): продукт держится сам, поломку ловит машина, не пенсионер.
//
// Принцип (урок Космоса 24.08): зелёный тест, который ничего не проверил, ХУЖЕ красного.
// Поэтому здесь НЕТ тихих пропусков. Если функция не извлеклась из js/app.js —
// щит падает с объяснением, а не рапортует «ок». Что нельзя проверить без живого
// браузера/облака — честно перечислено в конце как НЕ покрытое, не выдаётся за зелёное.
//
// Метод: вырезаем реальные чистые функции из js/app.js (как smoke-agent-router.mjs)
// и гоняем их в песочнице с подставными хранилищами. Тестируется РАБОЧИЙ код, не копия.

import fs from 'node:fs';
import vm from 'node:vm';

// Граница дня проверяется по Москве, где живёт Женя, а не по поясу машины, где гонится щит.
process.env.TZ = 'Europe/Moscow';

const source = fs.readFileSync('js/app.js', 'utf8');

function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`ЩИТ СЛОМАН: функция ${name} исчезла из js/app.js — путь больше не защищён`);
  const braceStart = source.indexOf('{', start);
  let depth = 0;
  for (let i = braceStart; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`ЩИТ СЛОМАН: не удалось вырезать функцию ${name}`);
}

function extractConstLine(name) {
  const re = new RegExp(`^const ${name}=.*;$`, 'm');
  const m = source.match(re);
  if (!m) throw new Error(`ЩИТ СЛОМАН: константа ${name} исчезла из js/app.js`);
  return m[0];
}

// Подставные хранилища — тест сам задаёт данные, реальные функции их читают.
const state = { notes: [], trash: [], tagRules: null, aiCalled: false };
const context = vm.createContext({
  console,
  getNotes: () => state.notes,
  getTrash: () => state.trash,
  getTagRules: () => state.tagRules,
  // Заглушки окружения — чтобы продуктовый путь разбора можно было гонять без браузера.
  // Сеть НЕ дёргаем: runAiAnalysis только отмечает факт вызова.
  saveNotes: (arr) => { state.notes = arr; },
  runAiAnalysis: () => { state.aiCalled = true; },
  showSheetCat: () => {},
  showCatHint: () => {},
  _renderAiResult: () => {},
  EI: null,
  document: { getElementById: () => null },
  // TAG_TO_CAT — многострочная карта тег→категория; для этих проверок важны сами теги,
  // а не подпись категории, поэтому пустой объект (tagsToPrimaryLabel вернёт null).
  TAG_TO_CAT: {},
});

// Порядок важен: сначала константы и мелкие хелперы, потом то, что на них опирается.
const pieces = [
  extractConstLine('IDEA_TAG'),
  extractConstLine('IDEA_TAG_ALIASES'),
  extractConstLine('FILED_FOLDER_PREFIX'),
  extractFunction('_cleanTag'),
  extractFunction('_tagKey'),
  extractFunction('normalizeIdeaTag'),
  extractFunction('normalizeAiTags'),
  extractFunction('_isFiledFolderTag'),
  extractFunction('pad'),
  extractConstLine('AI_LAYER_FIELDS'),
  extractFunction('_touchAi'),
  extractFunction('_aiFieldEmpty'),
  extractFunction('_mergeAiLayer'),
  extractConstLine('DONE_VERB_STEMS'),
  extractConstLine('DONE_PARTICIPLES'),
  extractConstLine('_CYR_EDGE'),
  extractConstLine('DONE_VERB_RE'),
  extractConstLine('DONE_PART_RE'),
  extractConstLine('DONE_NEGATORS_RE'),
  extractConstLine('_LINK_STOPWORDS'),
  extractFunction('_evidenceOfDone'),
  extractFunction('_sharedKeyword'),
  extractFunction('_mergeNoteArrays'),
  extractFunction('_mergeTrashArrays'),
  extractFunction('_searchNotes'),
  extractFunction('_localClassify'),
  extractFunction('tagsToPrimaryLabel'),
  extractFunction('_senseTrail'),
  extractFunction('_enrichNewNote'),
  extractFunction('_backfillSense'),
  extractFunction('_smartAnalyze'),
  extractFunction('parseDt'),
  extractFunction('_tsToIso'),
  extractFunction('_dayKey'),
  extractFunction('_nextRecurringTime'),
  extractFunction('_applyTombs'),
];
vm.runInContext(pieces.join('\n'), context);
const run = (expr) => vm.runInContext(expr, context);

let failed = 0;
let passed = 0;
function check(desc, cond) {
  if (cond) { passed += 1; console.log(`  ok  ${desc}`); }
  else { failed += 1; console.log(`  BAD ${desc}`); }
}
function section(title) { console.log(`\n${title}`); }

// ── ПУТЬ 1 + 5: запись не теряется при синхронизации/офлайн-догоне ──
// Сердце бага rz-v407: устройство B не должно стирать заметку устройства A при слепом push,
// а офлайн-догон = тот же merge. Если этот блок красный — пользователь теряет данные молча.
section('ПУТЬ 1+5 · слияние заметок не теряет и не воскрешает (ядро rz-v407)');
{
  state.trash = [];
  // локальная заметка, которой нет в облаке — выживает (офлайн-запись догнала облако)
  run('globalThis.__m = _mergeNoteArrays([{id:"a",updatedAt:5}], [])');
  check('локальная-только заметка выживает после merge', run('__m.length===1 && __m[0].id==="a"'));

  // облачная заметка, которой нет локально — выживает (заметка с другого устройства)
  run('globalThis.__m = _mergeNoteArrays([], [{id:"b",updatedAt:5}])');
  check('облачная-только заметка выживает после merge', run('__m.length===1 && __m[0].id==="b"'));

  // конфликт: новее по updatedAt побеждает
  run('globalThis.__m = _mergeNoteArrays([{id:"c",body:"new",updatedAt:20}], [{id:"c",body:"old",updatedAt:10}])');
  check('новее по updatedAt перезаписывает старое', run('__m.length===1 && __m[0].body==="new"'));

  // конфликт: старее локально НЕ затирает свежее облачное (иначе теряем правку с др. устройства)
  run('globalThis.__m = _mergeNoteArrays([{id:"d",body:"stale",updatedAt:5}], [{id:"d",body:"fresh",updatedAt:30}])');
  check('старое локально НЕ затирает свежее облачное', run('__m.length===1 && __m[0].body==="fresh"'));

  // локально удалённую заметку облако НЕ воскрешает
  state.trash = [{ id: 'z' }];
  run('globalThis.__m = _mergeNoteArrays([], [{id:"z",body:"zombie",updatedAt:99}])');
  check('удалённая заметка НЕ воскресает из облака', run('__m.length===0'));
  state.trash = [];
}

// ── ПУТЬ 3: разбор и ответ ИИ доживают до следующего запуска ──
// Корень 5 аудита штаба 18.09: с 08.07 ни один ответ ИИ не сохранился. Поля ИИ
// писались в существующую заметку без отметки времени, облако с той же updatedAt
// считалось таким же свежим и затирало разбор ещё до отправки. Тост «✦ ИИ ответил»
// показывался, работа модели и квота уходили впустую. Щит был зелёный (24/24),
// потому что ничью при слиянии никто не проверял.
section('ПУТЬ 3 · разбор и ответ ИИ не пропадают при синхронизации (корень 5, аудит 18.09)');
{
  state.trash = [];
  // ничья по updatedAt: облако без разбора больше НЕ съедает свежие теги
  run('globalThis.__m = _mergeNoteArrays([{id:"e",updatedAt:10,aiUpdatedAt:20,aiTags:["дом"],aiSummary:"СУТЬ"}], [{id:"e",updatedAt:10,aiTags:[]}])');
  check('ничья по updatedAt: теги разбора выживают', run('__m.length===1 && __m[0].aiTags.length===1 && __m[0].aiTags[0]==="дом"'));
  check('ничья по updatedAt: суть разбора выживает', run('__m[0].aiSummary==="СУТЬ"'));

  // ответ ИИ (aiReply/aiChat) на ничьей — тот же класс потери
  run('globalThis.__m = _mergeNoteArrays([{id:"f",updatedAt:10,aiUpdatedAt:20,aiReply:"ОТВЕТ-ИИ",aiChat:[{role:"ai",text:"ОТВЕТ-ИИ"}]}], [{id:"f",updatedAt:10,aiReply:null,aiChat:null}])');
  check('ничья по updatedAt: ответ ИИ выживает', run('__m[0].aiReply==="ОТВЕТ-ИИ" && __m[0].aiChat.length===1'));

  // тело правили на другом устройстве (оно свежее), но разбор был позже правки — переносим
  run('globalThis.__m = _mergeNoteArrays([{id:"g",body:"stale",updatedAt:5,aiUpdatedAt:40,aiReply:"ОТВЕТ-ИИ"}], [{id:"g",body:"fresh",updatedAt:30}])');
  check('разбор переезжает на свежее тело с другого устройства', run('__m[0].body==="fresh" && __m[0].aiReply==="ОТВЕТ-ИИ"'));

  // а вот ПОЗЖЕ правку человека переносом не перебиваем: убрал тег — тег не воскресает
  run('globalThis.__m = _mergeNoteArrays([{id:"h",updatedAt:5,aiUpdatedAt:5,aiTags:["дом","работа"]}], [{id:"h",updatedAt:50,aiUpdatedAt:5,aiTags:["дом"]}])');
  check('убранный человеком тег НЕ воскресает из старого разбора', run('__m[0].aiTags.length===1 && __m[0].aiTags[0]==="дом"'));

  // отметка слоя ИИ — отдельная: поднимать updatedAt нельзя (урок rz-v407 обратной стороной)
  run('globalThis.__n = {id:"i",updatedAt:777}; _touchAi(__n)');
  check('_touchAi ставит отметку слоя ИИ', run('__n.aiUpdatedAt>0'));
  check('_touchAi НЕ поднимает updatedAt тела (не спорит с правкой человека)', run('__n.updatedAt===777'));

  // правка заметки не должна стирать ответ ИИ: saveNote собирает item из prev
  // (чистой функцией это не проверить — лист читает DOM; проверяем сам путь в коде)
  check('saveNote переносит поля из prev, а не собирает заметку с нуля', /const item=\{\.\.\.\(prev\|\|\{\}\)/.test(source));
  state.notes = [];
}

// ── ПУТЬ 1 (удаление) + корзина ──
section('ПУТЬ 1 · корзина не теряет удаления при pull-до-push');
{
  run('globalThis.__t = _mergeTrashArrays([{id:"x",_deletedAt:10}], [])');
  check('локальное удаление выживает в merged корзине', run('__t.length===1 && __t[0].id==="x"'));
  run('globalThis.__t = _mergeTrashArrays([{id:"y",_deletedAt:50}], [{id:"y",_deletedAt:20}])');
  check('позднее удаление побеждает раннее', run('__t.length===1 && __t[0]._deletedAt===50'));
}

// ── ПУТЬ 3: «вспомнил когда надо» — поиск по смыслу, не только по буквам ──
// Сердце продукта. Заметка находится по разбору агента (aiSummary/aiTags),
// даже если в теле нет дословного слова запроса.
section('ПУТЬ 3 · поиск находит по смыслу (aiSummary/тег), не только по телу');
{
  state.trash = [];
  state.notes = [
    { id: 'p1', title: 'Код от домофона', body: '4729', aiSummary: 'пароль код доступ подъезд', aiTags: ['дом'], updatedAt: 3 },
    { id: 'p2', title: 'Молоко', body: 'купить 2 пачки', aiTags: ['покупки'], updatedAt: 2 },
  ];
  // запрос «пароль» — в теле p1 его НЕТ, есть в aiSummary разбора → должен найтись
  run('globalThis.__s = _searchNotes("пароль")');
  check('находит по смыслу из aiSummary (слова нет в теле)', run('__s.active.some(n=>n.id==="p1")'));
  // запрос по тегу
  run('globalThis.__s = _searchNotes("покупки")');
  check('находит по AI-тегу', run('__s.active.some(n=>n.id==="p2")'));
  // дословный поиск по телу тоже работает
  run('globalThis.__s = _searchNotes("молоко")');
  check('находит по дословному телу', run('__s.active.some(n=>n.id==="p2")'));
  // слишком короткий запрос — пусто (не заваливаем весь список)
  run('globalThis.__s = _searchNotes("п")');
  check('запрос <2 символов не возвращает мусор', run('__s.active.length===0 && __s.trash.length===0'));
  state.notes = [];
}

// ── ПУТЬ 3 · ЧЕСТНАЯ ВЕРСИЯ: смысл кладёт ПРОДУКТ, а не фикстура ──
// Проверки выше кладут aiSummary руками — они стерегут фикстуру, а не путь.
// Здесь запись проходит продуктовым путём, как при реальном сохранении.
// Замер 03.09 на живой базе: 151 заметка, aiSummary только у 40 (26%) → поиск по смыслу
// не работал для 111 записей (ядро 2.0, прод с 05.10).
section('ПУТЬ 3 · смысл создаёт ПРОДУКТ (не фикстура) — короткая запись становится находимой');
{
  state.trash = [];
  state.tagRules = { tags: { дом: { kw: ['домофон', 'подъезд', 'код'] } } };
  // «Код от домофона 4729» — 20 символов, ровно тот случай, ради которого продукт продаётся
  state.notes = [{ id: 'q1', title: 'Код от домофона', body: '4729', updatedAt: 3 }];
  run('EI = "q1"');
  run('_smartAnalyze("Код от домофона 4729")');
  check('продукт сам разметил короткую запись (не фикстура)', run('(getNotes()[0].aiTags||[]).length > 0'));
  // главный вопрос продукта: найдётся ли ДРУГИМ словом, которого нет в тексте
  run('globalThis.__s = _searchNotes("подъезд")');
  check('находится словом, которого нет в тексте («подъезд» → «Код от домофона»)',
        run('__s.active.some(n=>n.id==="q1")'));
  state.notes = []; run('EI = null');

  // Запись, созданная ОБЫЧНЫМ путём (главная строка / голос с главной), тоже обязана
  // получать смысл. Раньше разбор жил только в голосовой ветке при включённой ИИ-панели.
  run('globalThis.__n = _enrichNewNote({id:"q2", title:"Код от домофона", body:"4729"})');
  check('новая запись обогащается при сохранении (не только в голосовой ветке)',
        run('(__n.aiTags||[]).length > 0 && (__n._sense||"").length > 0'));
  state.notes = [run('__n')];
  run('globalThis.__s = _searchNotes("подъезд")');
  check('запись с главной находится словом не из текста', run('__s.active.some(n=>n.id==="q2")'));
  run('globalThis.__e = _enrichNewNote({id:"q3", title:"асдфг", body:"йцукен"})');
  check('без уверенного правила смысл НЕ выдумывается', run('!__e._sense'));

  // История догоняется, но только невидимым следом: updatedAt и видимые теги не трогаем
  // (иначе служебная разметка выиграет слияние у правки с другого устройства — урок rz-v407)
  state.notes = [{ id: 'q4', title: 'Код от домофона', body: '4729', aiTags: [], updatedAt: 7 }];
  run('_backfillSense()');
  check('старая запись догоняет смысл и находится словом не из текста',
        run('_searchNotes("подъезд").active.some(n=>n.id==="q4")'));
  check('догон НЕ трогает updatedAt и видимые теги',
        run('getNotes()[0].updatedAt===7 && getNotes()[0].aiTags.length===0'));
  state.notes = []; state.tagRules = null;
}

// ── ПУТЬ 1 (авто-тег) + 3 (findability): локальный классификатор по началу слова ──
// Урок соседа-Гили: маркер сверяется с началом слова, не подстрокой —
// «выкупались»/«записаться» не должны падать в покупки/api.
section('ПУТЬ 1/3 · классификатор ловит по началу слова, не подстрокой (урок Гили)');
{
  state.tagRules = { tags: { покупки: { kw: ['куп', 'магазин'] }, дом: { kw: ['домофон', 'квартир'] } } };
  run('globalThis.__c = _localClassify("купить хлеб в магазине")');
  check('«купить … магазине» → покупки, уверенно', run('__c.sure===true && __c.tags.includes("покупки")'));
  run('globalThis.__c = _localClassify("выкупались в море")');
  check('«выкупались» НЕ покупки (началось не с «куп»)', run('!__c.tags.includes("покупки")'));
  state.tagRules = null;
  run('globalThis.__c = _localClassify("что угодно")');
  check('без правил классификатор молчит, не падает', run('__c.sure===false && __c.tags.length===0'));
}

// ── ПУТЬ 4: напоминание срабатывает в срок — верный разбор времени ──
// Если parseDt врёт — напоминание молчит или бьёт не вовремя. Это тихая поломка.
section('ПУТЬ 4 · время напоминания разбирается точно (parseDt)');
{
  run('globalThis.__d = parseDt("2026-08-27T09:30")');
  check('ISO-строка → верные дата/часы/минуты', run('__d && __d.getFullYear()===2026 && __d.getMonth()===7 && __d.getDate()===27 && __d.getHours()===9 && __d.getMinutes()===30'));
  run('globalThis.__d = parseDt("1735730400000")');
  check('числовой timestamp разбирается', run('__d && !isNaN(__d.getTime())'));
  check('мусор → null (не мнимое срабатывание)', run('parseDt("завтра")===null && parseDt("")===null && parseDt(null)===null'));
  // окно «в срок»: за advance-минуты до времени попадаем в диапазон, задолго — нет
  run('globalThis.__due = (()=>{const t=parseDt("2026-08-27T09:30").getTime();const adv=30*60*1000;const at5min=t-5*60*1000;const at2h=t-2*60*60*1000;return {near:(t-at5min>=0&&t-at5min<=adv),far:(t-at2h>=0&&t-at2h<=adv)};})()');
  check('за 5 мин — в окне срабатывания', run('__due.near===true'));
  check('за 2 часа — ещё рано, не срабатывает', run('__due.far===false'));
}

// ── ПУТЬ 4: доказательство «уже сделано» отличается от намерения ──
// Женя 26.09 разрешил гасить напоминание по тексту, но ТОЛЬКО с подтверждением.
// Здесь стережём детектор: ложное доказательство = человек тихо пропустил таблетку.
// «купить» — это сам текст напоминания, «купил» — доказательство; отрицание рядом
// («ещё не купил», «надо купить») снимает доказательство.
section('ПУТЬ 4 · доказательство сделанного строгое: «купил» да, «купить» нет');
{
  check('«купил молоко» — доказательство', run('!!_evidenceOfDone("купил молоко")'));
  check('«оплатил интернет» — доказательство', run('!!_evidenceOfDone("оплатил интернет")'));
  check('«готово» — доказательство', run('!!_evidenceOfDone("готово")'));
  check('«записался к врачу» — доказательство (возвратное -ся)', run('!!_evidenceOfDone("записался к врачу")'));
  check('«купить молоко» НЕ доказательство (это само напоминание)', run('_evidenceOfDone("купить молоко")===null'));
  check('«ещё не купил» НЕ доказательство (отрицание)', run('_evidenceOfDone("ещё не купил")===null'));
  check('«надо купить хлеб» НЕ доказательство (намерение)', run('_evidenceOfDone("надо купить хлеб")===null'));
  check('«забыл купить» НЕ доказательство', run('_evidenceOfDone("забыл купить")===null'));
  check('«выкупались в море» НЕ доказательство (урок Гили: не подстрокой)', run('_evidenceOfDone("выкупались в море")===null'));
  // Этот случай упирается именно в границу слова: внутри «заготовок» лежит «готово».
  // Без границы детектор объявил бы дело сделанным по обрывку чужого слова.
  check('«готово» внутри другого слова («заготовок») не считается', run('_evidenceOfDone("заготовок побольше")===null'));
  check('пустой текст — молчит, а не «сделано»', run('_evidenceOfDone("")===null'));
  // связка «доказательство отдельной заметкой» ↔ «напоминание»
  check('«купил молоко» связывается с напоминанием «купить молоко»', run('_sharedKeyword("купил молоко","Купить молоко")==="молоко"'));
  check('«купил молоко» НЕ связывается с «позвонить маме»', run('_sharedKeyword("купил молоко","позвонить маме")===""'));
  check('связка не цепляется за служебные слова («надо», «завтра»)', run('_sharedKeyword("купил молоко завтра","надо завтра позвонить")===""'));
  // Сам гаситель спрашивает, а не закрывает. Проверяем не отступ и не расстояние
  // в символах, а факт: в теле функции каждый вызов doneReminder висит на кнопке.
  const offerBody = (source.match(/function _offerReminderClose\(noteId\)\{[\s\S]*?\n\}/) || [''])[0];
  check('гаситель напоминания есть в коде', offerBody.length > 0);
  check('погашение идёт через подтверждение (showActionToast), не молча', /showActionToast\(/.test(offerBody));
  const doneCalls = (offerBody.match(/doneReminder\(/g) || []).length;
  const onButton = (offerBody.match(/\(\)=>doneReminder\(/g) || []).length;
  check('doneReminder зовётся ТОЛЬКО из кнопки подтверждения', doneCalls > 0 && doneCalls === onButton);
}

// ── ПУТЬ 4 (повтор): напоминание гаснет и перепланируется ──
section('ПУТЬ 4 · повторяющееся напоминание находит следующее время');
{
  run('globalThis.__n = _nextRecurringTime(["09:00","21:00"])');
  check('следующее время в будущем, валидное', run('typeof __n==="number" && __n>Date.now()-1000'));
}

// ── ПУТЬ 1 (удаление папок) + мультидевайс: надгробия не воскрешают удалённое ──
// Тот же класс, что rz-v407: папка, удалённая на одном устройстве, не должна ожить
// из облака на другом. И наоборот — пересозданная позже удаления папка должна выжить.
// Раньше это стерегли 6 разовых юнит-тестов вне щита (BAG 4); теперь — на каждой сборке.
section('ПУТЬ 1 · надгробия папок: удалённое не воскресает, пересозданное живёт (BAG 4)');
{
  const key = 'f=>f.name';
  run(`globalThis.__kf = ${key}`);
  // папка удалена (метка 100) позже создания (10) → выкидывается при merge с облаком
  run('globalThis.__f = _applyTombs([{name:"старое",createdAt:10}], {"старое":100}, __kf)');
  check('удалённая папка НЕ воскресает из облака', run('__f.length===0'));
  // та же папка пересоздана (createdAt 200) уже ПОСЛЕ удаления (100) → остаётся
  run('globalThis.__f = _applyTombs([{name:"старое",createdAt:200}], {"старое":100}, __kf)');
  check('пересозданная после удаления папка выживает (строгое >)', run('__f.length===1'));
  // папка без надгробия — не трогаем
  run('globalThis.__f = _applyTombs([{name:"живое",createdAt:10}], {"другое":100}, __kf)');
  check('папка без метки удаления остаётся', run('__f.length===1 && __f[0].name==="живое"'));
  // порча входа (не массив) — graceful, не роняет синхронизацию
  run('globalThis.__f = _applyTombs(null, {}, __kf)');
  check('битый вход (не массив) не роняет merge', run('__f===null'));
}

// ── ПУТЬ 3 (календарь): запись стоит в СВОЁМ дне ──
// Раньше календарь брал день через toISOString() — по UTC: мысль в 01:30 по Москве
// падала на вчера, и никто не видел (точка выглядит одинаково). Тихая неправда.
section('ПУТЬ 3 · календарь считает день по локальной полуночи, не по UTC');
{
  // 24.09 01:30 МСК = 23.09 22:30 UTC
  check('запись в 01:30 МСК стоит в своём дне, не во вчерашнем', run('_dayKey(Date.UTC(2026,8,23,22,30))==="2026-09-24"'));
  // 23.09 23:30 МСК = 23.09 20:30 UTC
  check('запись в 23:30 МСК не уезжает на завтра', run('_dayKey(Date.UTC(2026,8,23,20,30))==="2026-09-23"'));
  check('в календаре не осталось дня по UTC (toISOString().slice(0,10))', !/toISOString\(\)\.slice\(0,\s*10\)/.test(source));
}

// ── ПУТЬ 1 (идея): мысль не теряется по дороге в репозиторий, когда облако на перерыве ──
// До 07.12 при 402 (квота облака) или без сети идея молча не доезжала до IDEAS_NEAR_TERM:
// заметка на телефоне есть, а в общей полке идей — нет, и никто не узнавал. Теперь она
// ложится в очередь и досылается, когда облако снова ответило. Гоняем настоящий код.
section('ПУТЬ 1 · идея при перерыве облака ждёт в очереди и досылается сама');
{
  const cut = (a, b) => { const i = source.indexOf(a); const j = i < 0 ? -1 : source.indexOf(b, i + a.length); return i >= 0 && j > i ? source.slice(i, j) : ''; };
  const ideaCode = cut('// ── SAVE IDEA TO REPO', '// ── FEEDBACK');
  const restCode = cut('let _cloudRestingUntil', '// Версия облака');
  check('код идеи и перерыва облака вырезался из app.js', ideaCode.length > 0 && restCode.length > 0);
  const T = 'Сделать кнопку для бабушки';
  async function прогон(statuses) {
    const store = {}; const toasts = []; let calls = 0;
    const env = {
      localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
      scopedKey: k => 'u_' + k, showToast: t => toasts.push(t), IDEA_TAG: 'идея',
      normalizeAiTags: t => t, isIdeaTag: t => t === 'идея', _hasIdeaContext: () => true,
      sb: { auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) } }, SUPABASE_EDGE_URL: 'x',
      fetch: async () => {
        const s = statuses[Math.min(calls++, statuses.length - 1)];
        if (s === 'net') throw new TypeError('Failed to fetch');
        return { ok: s === 200, status: s, text: async () => s === 402 ? '{"message":"exceed_egress_quota"}' : 'boom', json: async () => ({ saved: true, file: 'f' }) };
      },
      console: { warn() {}, info() {} },
    };
    try {
      const api = new Function(...Object.keys(env), ideaCode + restCode +
        ';return {_maybeSaveIdeaToRepo,_markCloudAwake,_isIdeaRepoSaved,_ideaRepoKey,_getIdeaRepoPending};')(...Object.values(env));
      await api._maybeSaveIdeaToRepo({ text: T, tags: ['идея'] });
      const ждёт = api._getIdeaRepoPending().length;
      api._markCloudAwake(); await new Promise(r => setTimeout(r, 20));
      return { ждёт, осталось: api._getIdeaRepoPending().length, сохранена: api._isIdeaRepoSaved(api._ideaRepoKey(T)), calls, toasts };
    } catch (e) { return { ошибка: String(e) }; }
  }
  const r402 = await прогон([402, 200]);
  check('402: идея легла в очередь, а не пропала', r402.ждёт === 1);
  check('402: человеку сказано «облако отдыхает»', (r402.toasts || []).some(t => /Облако отдыхает/.test(t)));
  check('402 → облако проснулось: идея дослана и снята из очереди', r402.сохранена === true && r402.осталось === 0);
  const rNet = await прогон(['net', 200]);
  check('нет сети: идея в очереди и досылается', rNet.ждёт === 1 && rNet.сохранена === true && rNet.осталось === 0);
  const r500 = await прогон([500, 200]);
  check('500 (ошибка не перерыва): очередь не копит мусор', r500.ждёт === 0);
  const rStill = await прогон([402, 402]);
  check('облако всё ещё лежит: идея остаётся в очереди, не теряется', rStill.осталось === 1 && rStill.сохранена === false);
}

// ── ИТОГ ──
console.log(`\n${'─'.repeat(48)}`);
console.log(`Проверок пройдено: ${passed}, провалено: ${failed}`);

console.log(`\nЧЕСТНО НЕ ПОКРЫТО здесь (нужен живой браузер/облако — не выдаём за зелёное):`);
console.log(`  · фактическая запись в localStorage и выживание после перезагрузки (path 1 — DOM/PWA)`);
console.log(`  · расшифровка голоса SpeechRecognition → заметка (path 2 — только на устройстве)`);
console.log(`  · реальный офлайн-догон: flush очереди при возврате сети (path 5 — сеть+Supabase)`);
console.log(`  · настоящее срабатывание уведомления/VAPID-пуша (path 4 — служба ОС)`);
console.log(`  Это проверяется руками по texts/TEST_GRID.md. Здесь — только чистая логика ядра.`);

if (failed) {
  console.error(`\n❌ ЗОЛОТОЙ ЩИТ ПРОБИТ: ${failed} провал(ов). НЕ деплоить — путь пользователя под угрозой.`);
  process.exit(1);
}
console.log(`\n✅ Золотой щит цел: ядро пяти путей держится.`);
