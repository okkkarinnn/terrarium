/**
 * Все тексты сайта. Правьте здесь: искать по коду ничего не нужно.
 * Правила: кнопка = короткий глагол, заголовок шага = вопрос, подпись = одна фраза «кто + что делает».
 * {n} и {all} подставляются сами. Ключи в ru и en должны совпадать.
 * В index.html остались только заголовок вкладки, описание для поисковиков и строка для браузеров без JavaScript.
 */
export const TEXTS = {
  ru: {
    // вкладка браузера
    title: 'Тихая банка: что внутри закрытого мира?',
    description: 'Закрытая экосистема в банке держится на круговороте: песок, мох, жучки, грибы и снова песок. Пройди круг и сломай одно звено.',

    // загрузка и вступление
    intro: 'Открой банку',
    loading: 'Загрузка модели',
    slow: 'Модель грузится, подожди или обнови страницу',
    failed: 'Модель не загрузилась, проверь интернет',

    // шаги
    heroTitle: 'Что внутри закрытого мира?',
    heroText: 'Стекло впускает только свет, всё остальное жильцы делают друг для друга.',
    sandTitle: 'Из чего всё строится?',
    sandText: 'Песок хранит воду и минералы, из которых растёт всё живое.',
    mossTitle: 'Кто делает пищу?',
    mossText: 'Мох и куст готовят из света еду и кислород для всей банки.',
    beetlesTitle: 'Кто ест?',
    beetlesText: 'Жучки сдерживают мох и оставляют корм грибам.',
    mushroomsTitle: 'Кто всё возвращает?',
    mushroomsText: 'Грибы разбирают листья и помёт на минералы для песка.',

    // финал: whole = круг цел, остальное = что сломано
    finaleTitle: 'Что если сломать звено?',
    finaleText: {
      whole: 'Круг замкнулся. Светлячков привлёк влажный мох, а мигают они, чтобы найти пару.',
      water: 'Воды слишком много: мох разросся, жучков уже пятеро, скоро еды не хватит.',
      beetles: 'Без жучков мох душит соседей, а грибы голодают. Светлячки тоже жуки, они исчезли.',
      dry: 'Без воды мох засох, жучки голодают, светлячкам негде растить личинок.',
    },

    // кнопки
    cards: 'Осмотреть',
    chain: 'Показать круг',
    next: 'Дальше',
    back: 'Назад',
    again: 'Пройти снова',
    toTop: 'В начало', // на телефоне, в углу
    mend: 'Вернуть звено',
    water: 'Полить',
    noBeetles: 'Убрать жучков',
    dry: 'Пересушить',
    retry: 'Повторить',
    close: 'Закрыть',

    // схема круга
    ringSand: 'Песок',
    ringMoss: 'Мох и куст',
    ringBeetles: 'Жучки',
    ringMushrooms: 'Грибы',

    // баланс
    balance: 'Баланс:',
    ecosystem: 'экосистема',
    states: { dry: 'пересохла', stable: 'стабильна', crowded: 'перенаселена', overgrown: 'заросла' },

    // панель «Показать круг»
    chainTitle: 'Круговорот',
    chainText: 'Песок поит мох, мох кормит жучков, жучки кормят грибы, а грибы возвращают всё песку.',

    // панель «Осмотреть»
    cardsTitle: 'Кто в банке',
    seen: 'Изучено {n} из {all}',
    hint: 'Предметы в банке тоже нажимаются.',
    card: {
      sand: { name: 'Песок', text: 'Песок отводит лишнюю воду вниз и спасает корни от гнили.' },
      moss: { name: 'Мох', text: 'Мох держит влагу, как губка, и бережёт банку от засухи.' },
      bush: { name: 'Куст', text: 'Куст укрывает всех тенью и роняет листья.' },
      stones: { name: 'Камни', text: 'Камни копят тепло днём и греют соседей ночью.' },
      beetles: { name: 'Жучки', text: 'Божья коровка ловит тлю и защищает куст.' },
      mushrooms: { name: 'Грибы', text: 'Грибы выдыхают углекислый газ, нужный листьям.' },
      jar: { name: 'Банка', text: 'Стекло собирает пар и возвращает всем ту же воду.' },
    },

    // читает вслух экранный диктор
    language: 'Язык',
    humidity: 'Влажность',
    experiments: 'Сломать звено',
  },

  en: {
    title: 'The Quiet Jar: what lives in a closed world?',
    description: 'A closed ecosystem in a jar runs on a cycle: sand, moss, beetles, mushrooms and back to sand. Follow the cycle and break one link.',

    intro: 'Open the jar',
    loading: 'Loading the model',
    slow: 'The model is loading, wait or refresh the page',
    failed: 'The model didn’t load, check your connection',

    heroTitle: 'What lives in a closed world?',
    heroText: 'Glass lets in nothing but light; those inside make the rest for each other.',
    sandTitle: 'What is it built from?',
    sandText: 'Sand stores the water and minerals that all life grows from.',
    mossTitle: 'Who makes the food?',
    mossText: 'Moss and the bush cook light into food and oxygen for the whole jar.',
    beetlesTitle: 'Who eats?',
    beetlesText: 'Beetles keep the moss in check and leave food for the mushrooms.',
    mushroomsTitle: 'Who gives it back?',
    mushroomsText: 'Mushrooms break leaves and droppings down into minerals for the sand.',

    finaleTitle: 'What if a link breaks?',
    finaleText: {
      whole: 'The cycle has closed. Damp moss drew the fireflies, and they flash to find a mate.',
      water: 'Too much water: the moss has spread, there are five beetles, and food will soon run out.',
      beetles: 'Without beetles, moss smothers its neighbours and mushrooms starve. Fireflies are beetles too, so they’re gone.',
      dry: 'Without water the moss has withered, the beetles starve and fireflies have nowhere to raise larvae.',
    },

    cards: 'Explore',
    chain: 'Show cycle',
    next: 'Next',
    back: 'Back',
    again: 'Start again',
    toTop: 'To start',
    mend: 'Restore link',
    water: 'Water',
    noBeetles: 'Remove beetles',
    dry: 'Dry out',
    retry: 'Retry',
    close: 'Close',

    ringSand: 'Sand',
    ringMoss: 'Moss, bush',
    ringBeetles: 'Beetles',
    ringMushrooms: 'Mushrooms',

    balance: 'Balance:',
    ecosystem: 'the ecosystem is',
    states: { dry: 'dried out', stable: 'stable', crowded: 'overcrowded', overgrown: 'overgrown' },

    chainTitle: 'The cycle',
    chainText: 'Sand waters the moss, moss feeds the beetles, beetles feed the mushrooms, and mushrooms return it all to the sand.',

    cardsTitle: 'In the jar',
    seen: '{n} of {all} explored',
    hint: 'Things in the jar are clickable too.',
    card: {
      sand: { name: 'Sand', text: 'Sand drains extra water away and saves roots from rot.' },
      moss: { name: 'Moss', text: 'Moss holds water like a sponge and guards the jar from drought.' },
      bush: { name: 'Bush', text: 'The bush shades everyone and drops its leaves.' },
      stones: { name: 'Stones', text: 'Stones store warmth by day and heat their neighbours at night.' },
      beetles: { name: 'Beetles', text: 'The ladybird hunts aphids and protects the bush.' },
      mushrooms: { name: 'Mushrooms', text: 'Mushrooms breathe out the carbon dioxide that leaves need.' },
      jar: { name: 'Jar', text: 'Glass catches vapour and gives everyone the same water back.' },
    },

    language: 'Language',
    humidity: 'Humidity',
    experiments: 'Break a link',
  },
};
