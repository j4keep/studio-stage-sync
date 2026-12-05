export type TriviaQuestion = {
  q: string;
  options: string[];
  a: number;
  category: string;
};

export const TRIVIA_BANK: TriviaQuestion[] = [
  { q: "Which artist released the album 'Thriller'?", options: ["Prince", "Michael Jackson", "Stevie Wonder", "Lionel Richie"], a: 1, category: "Music" },
  { q: "How many keys are on a standard piano?", options: ["76", "88", "92", "61"], a: 1, category: "Music" },
  { q: "Which rapper co-founded Roc-A-Fella Records?", options: ["Nas", "Jay-Z", "Diddy", "Dr. Dre"], a: 1, category: "Music" },
  { q: "'Bohemian Rhapsody' was recorded by which band?", options: ["Queen", "The Beatles", "The Who", "Pink Floyd"], a: 0, category: "Music" },
  { q: "Which instrument typically has six strings?", options: ["Violin", "Guitar", "Cello", "Banjo"], a: 1, category: "Music" },
  { q: "Who directed the movie 'Get Out'?", options: ["Spike Lee", "Jordan Peele", "Ryan Coogler", "Barry Jenkins"], a: 1, category: "Movies" },
  { q: "Which movie features the character Vito Corleone?", options: ["Goodfellas", "Scarface", "The Godfather", "Casino"], a: 2, category: "Movies" },
  { q: "In 'The Lion King', what is Simba's father's name?", options: ["Mufasa", "Scar", "Rafiki", "Zazu"], a: 0, category: "Movies" },
  { q: "Which studio produces the Marvel Cinematic Universe?", options: ["DC Studios", "Marvel Studios", "Pixar", "Lionsgate"], a: 1, category: "Movies" },
  { q: "How many players are on the court per NBA team?", options: ["5", "6", "7", "11"], a: 0, category: "Sports" },
  { q: "Which sport uses a shuttlecock?", options: ["Squash", "Badminton", "Tennis", "Pickleball"], a: 1, category: "Sports" },
  { q: "How long is a marathon?", options: ["21.1 km", "42.2 km", "50 km", "30 km"], a: 1, category: "Sports" },
  { q: "Which country won the 2018 FIFA World Cup?", options: ["Brazil", "Germany", "France", "Croatia"], a: 2, category: "Sports" },
  { q: "How many points is a touchdown worth in the NFL?", options: ["3", "6", "7", "8"], a: 1, category: "Sports" },
  { q: "What is the capital of Japan?", options: ["Osaka", "Kyoto", "Tokyo", "Seoul"], a: 2, category: "World" },
  { q: "Which is the largest ocean?", options: ["Atlantic", "Indian", "Arctic", "Pacific"], a: 3, category: "World" },
  { q: "In the seven-continent model, how many continents are there?", options: ["5", "6", "7", "8"], a: 2, category: "World" },
  { q: "Which river runs through Egypt?", options: ["Amazon", "Nile", "Congo", "Danube"], a: 1, category: "World" },
  { q: "What is the tallest mountain above sea level?", options: ["K2", "Denali", "Everest", "Kilimanjaro"], a: 2, category: "World" },
  { q: "What does 'CPU' stand for?", options: ["Central Processing Unit", "Computer Power Unit", "Core Program Utility", "Central Program Unit"], a: 0, category: "Tech" },
  { q: "Which company created the iPhone?", options: ["Samsung", "Apple", "Google", "Nokia"], a: 1, category: "Tech" },
  { q: "What does the H in HTTP stand for?", options: ["Hypertext", "Hardware", "Hashes", "Hosts"], a: 0, category: "Tech" },
  { q: "How many bits are in a byte?", options: ["4", "8", "16", "32"], a: 1, category: "Tech" },
  { q: "Which planet is known as the Red Planet?", options: ["Venus", "Mars", "Jupiter", "Mercury"], a: 1, category: "Science" },
  { q: "Which gas do plants absorb for photosynthesis?", options: ["Oxygen", "Nitrogen", "Carbon dioxide", "Helium"], a: 2, category: "Science" },
  { q: "At standard atmospheric pressure, pure water freezes at what Celsius temperature?", options: ["0", "10", "-10", "32"], a: 0, category: "Science" },
  { q: "How many bones are in the adult human body?", options: ["186", "206", "226", "246"], a: 1, category: "Science" },
  { q: "What is the chemical symbol for gold?", options: ["Ag", "Go", "Au", "Gd"], a: 2, category: "Science" },
  {"q":"What is the largest planet in our solar system?","options":["Earth","Saturn","Jupiter","Neptune"],"a":2,"category":"Science"},
  {"q":"Which organ pumps blood around the body?","options":["Lungs","Heart","Liver","Kidneys"],"a":1,"category":"Science"},
  {"q":"What is the chemical symbol for oxygen?","options":["O","Ox","Og","Om"],"a":0,"category":"Science"},
  {"q":"How many legs does a spider have?","options":["Six","Ten","Four","Eight"],"a":3,"category":"Science"},
  {"q":"Which force keeps planets in orbit around the Sun?","options":["Magnetism","Gravity","Friction","Electricity"],"a":1,"category":"Science"},
  {"q":"Which country is home to the city of Rome?","options":["Spain","Italy","Greece","France"],"a":1,"category":"World"},
  {"q":"What is the capital of Canada?","options":["Toronto","Vancouver","Ottawa","Montreal"],"a":2,"category":"World"},
  {"q":"On which continent is Kenya?","options":["Africa","Asia","Europe","South America"],"a":0,"category":"World"},
  {"q":"Which country has the city of Sydney?","options":["New Zealand","Canada","Australia","Ireland"],"a":2,"category":"World"},
  {"q":"Which ocean lies between Africa and Australia?","options":["Atlantic","Arctic","Pacific","Indian"],"a":3,"category":"World"},
  {"q":"How many rings are on the Olympic symbol?","options":["Four","Five","Six","Seven"],"a":1,"category":"Sports"},
  {"q":"In tennis, what is a score of zero called?","options":["Love","Nil","Blank","Duck"],"a":0,"category":"Sports"},
  {"q":"Which sport is played at Wimbledon?","options":["Golf","Cricket","Tennis","Rugby"],"a":2,"category":"Sports"},
  {"q":"How many holes are in a standard full round of golf?","options":["9","12","15","18"],"a":3,"category":"Sports"},
  {"q":"Which sport uses a puck on ice?","options":["Ice hockey","Baseball","Volleyball","Football"],"a":0,"category":"Sports"},
  {"q":"Which family of instruments includes the trumpet?","options":["Strings","Brass","Woodwind","Percussion"],"a":1,"category":"Music"},
  {"q":"How many beats does a quarter note receive in 4/4 time?","options":["Two","Four","One","Three"],"a":2,"category":"Music"},
  {"q":"Which instrument is typically played with a bow?","options":["Trumpet","Piano","Flute","Violin"],"a":3,"category":"Music"},
  {"q":"What term means the speed of a piece of music?","options":["Tempo","Pitch","Harmony","Timbre"],"a":0,"category":"Music"},
  {"q":"Which instrument has black and white keys?","options":["Trombone","Piano","Drum","Harp"],"a":1,"category":"Music"},
  {"q":"What is the name of the cowboy in Toy Story?","options":["Buzz","Rex","Woody","Hamm"],"a":2,"category":"Movies"},
  {"q":"Which film features a snowman named Olaf?","options":["Moana","Tangled","Brave","Frozen"],"a":3,"category":"Movies"},
  {"q":"What kind of animal is Nemo in Finding Nemo?","options":["Clownfish","Dolphin","Turtle","Seahorse"],"a":0,"category":"Movies"},
  {"q":"Which film series features Hogwarts?","options":["Star Wars","Harry Potter","Jurassic Park","The Matrix"],"a":1,"category":"Movies"},
  {"q":"In The Wizard of Oz, what color is the famous brick road?","options":["Blue","Red","Yellow","Green"],"a":2,"category":"Movies"},
  {"q":"What does USB stand for?","options":["Unified System Board","Universal Serial Bus","User Signal Base","Universal Storage Box"],"a":1,"category":"Tech"},
  {"q":"Which device directs network traffic between networks?","options":["Monitor","Keyboard","Printer","Router"],"a":3,"category":"Tech"},
  {"q":"Which of these is an operating system?","options":["Linux","HDMI","JPEG","USB"],"a":0,"category":"Tech"},
  {"q":"What does RAM stand for?","options":["Read Access Module","Remote Array Memory","Random Access Memory","Rapid Automatic Mode"],"a":2,"category":"Tech"},
  {"q":"Which file extension commonly represents an image?","options":[".mp3",".png",".exe",".txt"],"a":1,"category":"Tech"},
  {"q":"What is 12 multiplied by 8?","options":["84","88","96","108"],"a":2,"category":"Math"},
  {"q":"How many degrees are in a right angle?","options":["90","45","180","360"],"a":0,"category":"Math"},
  {"q":"What is the square root of 144?","options":["10","11","14","12"],"a":3,"category":"Math"},
  {"q":"How many sides does a hexagon have?","options":["Five","Six","Seven","Eight"],"a":1,"category":"Math"},
  {"q":"What is one quarter of 100?","options":["20","40","25","50"],"a":2,"category":"Math"},
  {"q":"Which ancient civilization built the pyramids at Giza?","options":["Romans","Vikings","Mayans","Egyptians"],"a":3,"category":"History"},
  {"q":"In which year did the first crewed Moon landing occur?","options":["1969","1959","1979","1989"],"a":0,"category":"History"},
  {"q":"Which city was buried by Vesuvius in 79 CE?","options":["Athens","Pompeii","Venice","Cairo"],"a":1,"category":"History"},
  {"q":"Who was the first president of the United States?","options":["John Adams","Thomas Jefferson","George Washington","James Madison"],"a":2,"category":"History"},
  {"q":"Which invention is Johannes Gutenberg associated with in Europe?","options":["Telephone","Steam engine","Radio","Movable-type printing press"],"a":3,"category":"History"},
];

export const TRIVIA_ROUND = 12;

export function pickQuestions(count = TRIVIA_ROUND): number[] {
  const ids = TRIVIA_BANK.map((_, i) => i);
  for (let i = ids.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  return ids.slice(0, count);
}

/** CPU accuracy can rise across the three-stage battle. */
export function computerAnswer(questionIndex: number, accuracy = 0.65): number {
  const q = TRIVIA_BANK[questionIndex];
  if (Math.random() < Math.max(0.2, Math.min(0.9, accuracy))) return q.a;
  const wrong = q.options.map((_, i) => i).filter((i) => i !== q.a);
  return wrong[Math.floor(Math.random() * wrong.length)];
}
