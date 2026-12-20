// "Quiet Hours" - eleven people spend the winter in an old missile silo in the Eifel.
// Heights: floor 0 is the bottom of the silo (machines), 1 the rooms they live in, 2 the
// laboratory below the hatch; 'surface' is outside.

const p = (x, z, floor = 'surface') => ({ x, z, floor });

export const quietHours = {
  id: 'quiet-hours',
  title: 'Quiet Hours',
  blurb: 'Eleven strangers, one old missile silo, the worst winter in memory. Something keeps calling the dead to the hatch, and you are the only one who can repair things.',
  length: 'about 45 minutes, three endings',
  you: 'Juna Brandt',
  seed: 4107,

  cast: {
    edda: { name: 'Dr. Edda Reimann', role: 'hearing specialist', look: 'survivor_female', gear: { bat: 1 } },
    henning: { name: 'Henning Kroll', role: 'ran the silo museum', look: 'survivor_male', gear: { bat: 1 } },
    miriam: { name: 'Miriam Osei', role: 'drove the bus', look: 'survivor_female', gear: { pistol: 1, bullet: 400 } },
    pavel: { name: 'Pavel Novak', role: 'cook', look: 'survivor_male', gear: { knife: 1 } },
    tilo: { name: 'Tilo Wirth', role: 'lookout', look: 'survivor_male', gear: { pistol: 1, bullet: 400 } },
    ada: { name: 'Ada Wirth', role: 'lookout', look: 'survivor_female', gear: { crossbow: 1, arrow: 300 } },
  },

  places: {
    bunk: p(-7, 7, 1), table: p(0, 1, 1), kitchen: p(7, -7, 1), corner: p(-6, -1, 1), medbay: p(6, 6, 1),
    engine: p(5, 6, 0), engineside: p(3, 7.5, 0), store: p(-6, 7, 0), fans: p(7, -6, 0), fanside: p(5, -4, 0), pumps: p(-6, 1, 0), tooldesk: p(0, 9.5, 0),
    lab: p(5, -5, 2), desk: p(2, -5, 2), pen: p(8, -5, 2), hatch: p(-0.25, -8.5, 2), labdoor: p(-5, 2, 2),
    yard: p(0, -7), yardnorth: p(-3, -12), yardeast: p(5, -8), yardwest: p(-5, -8), yardsouth: p(1, -4), gate: p(0.25, -0.5),
    road: p(20, -4), village: p(36, -6), garage: p(44, -15), bakery: p(44, 5), farmyard: p(30, 16), pharmacy: p(54, -5),
    fieldedge: p(24, 12), snare: p(22, 8), clinicroad: p(-24, 6), clinic: p(-43, 12), clinicroom: p(-46, 10),
    north: p(4, -48), east: p(48, 0), west: p(-46, -6), south: p(2, 46), ridge: p(-6, 52), bend: p(-50, -18),
  },

  items: {
    fuse: { name: 'Main fuse', text: 'Ceramic, as long as a hand.' },
    diesel: { name: 'Diesel canister', text: 'Twenty litres.' },
    medicine: { name: 'Medicine', text: 'Antibiotics, mostly in date.' },
    flour: { name: 'Sack of flour', text: 'Bread for three weeks.' },
    coil: { name: 'Copper coil', text: 'From a welding set. Good for an electromagnet.' },
    amplifier: { name: 'Amplifier', text: 'From a hearing booth. Clean down to twenty hertz.' },
    recorder: { name: 'Field recorder', text: 'Shows the pitch of whatever it hears.' },
    belt: { name: 'Drive belt', text: 'For the generator. Worn, but whole.' },
  },
  carry: 3, // how much of it fits on one supply run

  // A thing to walk up to and use. `if`: only there with these flags. `take`: goes into the bag.
  objects: {
    deadengine: { name: 'Generator', look: 'engine', at: 'engine', hold: 2, text: 'The belt is gone and the cover is cold.' },
    beltbox: { name: 'Tool bench', look: 'bench', at: 'tooldesk', hold: 1.5, take: 'belt', text: 'A drive belt, under a stack of museum leaflets.' },
    garagefuse: { name: 'Fuse box', look: 'box', at: 'garage', hold: 1.5, take: 'fuse', supply: true },
    garagediesel: { name: 'Diesel canister', look: 'canister', at: 'farmyard', hold: 1, take: 'diesel', supply: true },
    pharmacyshelf: { name: 'Medicine cabinet', look: 'box', at: 'pharmacy', hold: 1.5, take: 'medicine', supply: true },
    bakerysack: { name: 'Sack of flour', look: 'sack', at: 'bakery', hold: 1, take: 'flour', supply: true },
    welder: { name: 'Welding set', look: 'engine', at: 'village', hold: 2, take: 'coil', supply: true, text: 'The copper coil comes out in one piece.' },
    panel: { name: 'Switch panel', look: 'panel', at: 'engineside', hold: 1.5, text: 'The new fuse clicks in. The lights stop flickering.' },
    trialdesk: { name: 'Trial desk', look: 'desk', at: 'desk', trial: true, if: 'subject' },
    booth: { name: 'Hearing booth', look: 'panel', at: 'clinicroom', hold: 2, take: 'amplifier', if: 'clinicrun', text: 'Four screws and it is yours.' },
    listengenerator: { name: 'Generator (listen)', look: 'mark', at: 'engineside', hold: 1, listen: 'generator', if: 'has_recorder' },
    listenpumps: { name: 'Water pumps (listen)', look: 'pump', at: 'pumps', hold: 1, listen: 'pumps', if: 'has_recorder' },
    listenfans: { name: 'Air fans (listen)', look: 'fan', at: 'fans', hold: 1, listen: 'fans', if: 'has_recorder' },
    fanswitch: { name: 'Fan switch', look: 'panel', at: 'fanside', hold: 3, if: 'decided', text: 'Your hand stays on the lever a moment longer than it has to.' },
  },

  chapters: [
    {
      id: 'night', title: 'Night Shift', start: 'bunk', time: 0.02,
      people: { miriam: 'table', pavel: 'kitchen', henning: 'engineside', edda: 'lab', tilo: 'hatch', ada: 'labdoor' },
      intro: 'It is the fourth week of snow. You wake because it is too quiet: the generator has stopped.',
      goals: [
        { id: 'miriam', kind: 'talk', who: 'miriam', node: 'night1', text: 'Find out from Miriam what happened' },
        { id: 'henning', kind: 'talk', who: 'henning', node: 'night4', text: 'Go down to Henning at the generator' },
        { id: 'belt', kind: 'use', object: 'beltbox', text: 'Find a drive belt at the tool bench' },
        { id: 'fit', kind: 'use', object: 'deadengine', needs: 'belt', text: 'Fit the belt and start the generator', do: [{ set: 'power' }, { note: 'The generator runs again, on the last of the diesel.' }] },
        { id: 'report', kind: 'talk', who: 'miriam', node: 'night7', text: 'Tell Miriam the power is back' },
      ],
    },
    {
      id: 'top', title: 'Up Top', start: 'table', time: 0.36,
      people: { miriam: 'hatch', pavel: 'kitchen', henning: 'engineside', edda: 'lab', tilo: 'yard', ada: 'yardeast' },
      intro: 'First light. The village is four hundred steps to the east. Nobody has been there for nine days.',
      goals: [
        { id: 'brief', kind: 'talk', who: 'tilo', node: 'top1', text: 'Climb up to Tilo in the yard', do: [{ kit: { pistol: 1, bullet: 60, bat: 1, medkit: 2 } }] },
        { id: 'loot', kind: 'carry', text: 'Search the village. You can carry three things home', start: [{ zombies: 3, at: 'village' }, { zombies: 2, at: 'garage' }, { zombies: 2, at: 'farmyard' }] },
        { id: 'home', kind: 'go', to: 'yard', r: 4, text: 'Bring it back to the yard' },
        { id: 'fuse', kind: 'use', object: 'panel', needs: 'fuse', if: 'has_fuse', text: 'Fit the new main fuse beside the generator', do: [{ set: 'fused' }] },
        { id: 'count', kind: 'talk', who: 'pavel', node: 'top4', text: 'Show Pavel in the kitchen what you brought' },
      ],
    },
    {
      id: 'bench', title: "Edda's Bench", start: 'table', time: 0.55,
      people: { miriam: 'table', pavel: 'kitchen', henning: 'pumps', edda: 'desk', tilo: 'yard', ada: 'yardeast' },
      intro: 'Dr. Reimann has asked for you. She has drawn a circle on the laboratory floor and will not say what it is for.',
      goals: [
        { id: 'edda', kind: 'talk', who: 'edda', node: 'bench1', text: 'See Edda in the laboratory' },
        { id: 'catch', kind: 'capture', at: 'snare', text: 'Lay the snare (Q) at the edge of the field and tie up what walks into it', start: [{ snares: 2 }, { zombies: 1, at: 'fieldedge', lone: true }] },
        { id: 'threshold', kind: 'trial', trial: 'threshold', text: 'Run the first trial at the desk: find the pitch it turns to', start: [{ set: 'subject' }, { note: 'Tilo and Ada hauled it down on a door. It is in the pen now.' }], do: [{ tool: 'lure', n: 3 }, { set: 'lure' }] },
        { id: 'talk', kind: 'talk', who: 'edda', node: 'bench4', text: 'Tell Edda what you saw' },
      ],
    },
    {
      id: 'hatch', title: 'The Hatch', start: 'hatch', time: 0.74,
      people: { miriam: 'yardsouth', pavel: 'hatch', henning: 'engineside', edda: 'lab', tilo: 'yardnorth', ada: 'yardeast' },
      intro: 'Ada saw them first: a dark line on the snow, and it is not the wood.',
      goals: [
        { id: 'miriam', kind: 'talk', who: 'miriam', node: 'hatch1', text: 'Meet Miriam in the yard', do: [{ kit: { bullet: 80, medkit: 2 } }, { wood: 40 }] },
        { id: 'hold', kind: 'hold', text: 'Hold the yard', waves: [{ n: 6, every: 1.6, from: ['east'] }, { n: 8, every: 1.4, from: ['north', 'east'], pause: 14 }, { n: 10, every: 1.2, from: ['north', 'south'], pause: 14 }], do: [{ note: 'They came from three sides, and all of them came straight here.' }] },
        { id: 'after', kind: 'talk', who: 'ada', node: 'hatch3', text: 'See how Ada is' },
      ],
    },
    {
      id: 'hear', title: 'What They Hear', start: 'table', time: 0.4,
      people: { miriam: 'table', pavel: 'labdoor', henning: 'pumps', edda: 'desk', tilo: 'yard', ada: 'medbay' },
      intro: 'Three nights without sleep. Edda says the lure is only half of an answer.',
      goals: [
        { id: 'edda', kind: 'talk', who: 'edda', node: 'hear1', text: 'Hear what Edda needs', do: [{ set: 'clinicrun' }, { kit: { bullet: 40 } }] },
        { id: 'booth', kind: 'use', object: 'booth', text: 'Take the amplifier from the hearing clinic in the west', start: [{ zombies: 4, at: 'clinicroad' }, { zombies: 3, at: 'clinic' }] },
        { id: 'back', kind: 'go', to: 'desk', r: 3, text: 'Bring it to the laboratory' },
        { id: 'pavel', kind: 'talk', who: 'pavel', node: 'hear3', text: 'Pavel is blocking the laboratory door. Talk to him' },
        { id: 'silence', kind: 'trial', trial: 'silence', if: '!stopped', text: 'Second trial: find out what is left when it cannot hear or see', do: [{ set: 'silence' }] },
        { id: 'counter', kind: 'trial', trial: 'counter', if: '!stopped', text: 'Third trial: find the pitch that drives it back', do: [{ tool: 'repeller', n: 1 }, { set: 'counter' }, { set: 'alltrials' }] },
        { id: 'close', kind: 'talk', who: 'edda', node: 'hear6', text: 'Talk to Edda', do: [{ give: 'recorder' }] },
      ],
    },
    {
      id: 'hum', title: 'The Hum', start: 'lab', time: 0.95,
      people: { miriam: 'table', pavel: 'kitchen', henning: 'tooldesk', edda: 'desk', tilo: 'hatch', ada: 'medbay' },
      intro: 'With the desk switched off, the needle of the recorder should lie still. It does not.',
      goals: [
        { id: 'listen', kind: 'find', object: 'listenfans', text: 'Something down in the machines hums at the pitch that draws them. Listen to each one, then tell Henning which it is' },
        { id: 'henning', kind: 'talk', who: 'henning', node: 'hum1', text: 'Confront Henning' },
        { id: 'tell', kind: 'talk', who: 'miriam', node: 'hum4', text: 'Decide what Miriam hears' },
      ],
    },
    {
      id: 'quiet', title: 'Quiet Hours', start: 'table', time: 0.76,
      people: { miriam: 'table', pavel: 'table', henning: 'fanside', edda: 'corner', tilo: 'yardnorth', ada: 'yardeast' },
      intro: 'Tilo counts them until he stops counting. There is one night left to do something about it.',
      goals: [
        { id: 'council', kind: 'talk', who: 'miriam', node: 'quiet1', text: 'Sit down with the others', do: [{ set: 'decided' }, { kit: { bullet: 120, medkit: 3, grenade: 3 } }, { tool: 'lure', n: 3 }] },
        { id: 'switch', kind: 'use', object: 'fanswitch', text: 'Go down to the fans and do it' },
        { id: 'siege', kind: 'hold', if: '!off', text: 'Hold the yard until it is done', waves: [{ n: 8, every: 1.2, from: ['north', 'west'] }, { n: 10, every: 1.1, from: ['east', 'south'], pause: 12 }, { n: 12, every: 1, from: ['north', 'east', 'west'], pause: 12 }] },
        { id: 'walk', kind: 'go', to: 'ridge', r: 6, if: 'off', text: 'Lead them over the southern ridge', start: [{ move: 'miriam', follow: true }, { move: 'pavel', follow: true }, { move: 'edda', follow: true }, { move: 'henning', follow: true }, { move: 'tilo', follow: true }, { move: 'ada', follow: true }, { zombies: 7, at: 'south', lone: true }] },
        { id: 'leave', kind: 'go', to: 'bend', r: 6, if: 'loud', text: 'Leave by the western road while they come to the hum', start: [{ move: 'miriam', follow: true }, { move: 'edda', follow: true }, { move: 'tilo', follow: true }, { move: 'ada', follow: true }, { move: 'pavel', follow: true }] },
        { id: 'listenagain', kind: 'talk', who: 'edda', node: 'quiet9', if: 'stay', text: 'Find Edda. Listen' },
      ],
    },
  ],

  talks: {
    night1: { who: 'miriam', text: 'You felt it too. One cough, then nothing. Henning is down there swearing at it. Without power the air goes stale by noon.', answers: [
      { t: 'How is everybody?', to: 'night2' },
      { t: 'I am on my way.', end: true },
    ] },
    night2: { who: 'miriam', text: 'Cold and pretending not to be. Eleven people, one pot of soup. Pavel has counted the tins twice tonight, and he did not like it the second time either.', answers: [
      { t: 'And the doctor?', to: 'night3' },
      { t: 'I will get the heat back.', end: true },
    ] },
    night3: { who: 'miriam', text: 'Awake. Edda is always awake. She sits under the hatch and writes down when they scratch. She says they do it on a schedule.', answers: [
      { t: 'The dead keep a schedule?', to: 'night2b' },
      { t: 'First the generator.', end: true },
    ] },
    night2b: { who: 'miriam', text: 'Ask her yourself. I drive a bus. Drove one.', answers: [{ t: 'First the generator.', end: true }] },
    night4: { who: 'henning', text: 'Careful, the floor is wet. She ate her belt. Thirty years I told school classes that this engine outlives us all.', answers: [
      { t: 'Is there a spare?', to: 'night5' },
      { t: 'Was it the only thing that broke?', to: 'night6' },
    ] },
    night5: { who: 'henning', text: 'Tool bench, behind you, under the leaflets. Take the long one.', answers: [{ t: 'Hold the lamp for me.', end: true }] },
    night6: { who: 'henning', text: 'The only... yes. Yes, of course. Old machines make noises. You will find a belt at the tool bench.', answers: [
      { t: 'You hesitated.', to: 'night5', do: [{ set: 'noticed' }] },
      { t: 'Good. The bench, then.', end: true },
    ] },
    night7: { who: 'miriam', text: 'Light! You should have heard them cheer. Now the bad part: Henning says the tank holds two more days.', answers: [
      { t: 'Then somebody has to go up.', to: 'night8' },
      { t: 'I will go. At first light.', end: true },
    ] },
    night8: { who: 'miriam', text: 'Somebody who knows what a fuse looks like. I hate that it is you. Take Tilo\'s advice, he watches them all day.', answers: [{ t: 'At first light.', end: true }] },

    top1: { who: 'tilo', text: 'Quiet so far. They stand around in the village like people waiting for a tram. Walk, do not run. You can carry three things, so choose well.', answers: [
      { t: 'What do we need most?', to: 'top2' },
      { t: 'What do you need?', to: 'top3' },
      { t: 'Keep the gate for me.', end: true },
    ] },
    top2: { who: 'tilo', text: 'Diesel at the farm. A main fuse at the garage, Henning keeps asking. The pharmacy is at the far end. Pavel wants flour. And there is a welding set by the well, if you care about copper.', answers: [
      { t: 'And if I bring the wrong three?', to: 'top3' },
      { t: 'Keep the gate for me.', end: true },
    ] },
    top3: { who: 'tilo', text: 'Ada has a cough she thinks I do not hear. I am not telling you what to carry. I am only telling you.', answers: [{ t: 'I understand. Keep the gate.', end: true }] },
    top4: { who: 'pavel', text: 'Let me see. No, do not explain it, put it on the table. Everything on this table is somebody eating or somebody not eating.', answers: [
      { t: 'Flour. Three weeks of bread.', if: 'has_flour', to: 'top5', do: [{ set: 'fed' }, { trust: 'pavel', n: 2 }] },
      { t: 'There was more. I could not carry it.', to: 'top6' },
    ] },
    top5: { who: 'pavel', text: 'Three weeks. I will say it in the morning, when they are all awake. Let them have one good thing at breakfast.', answers: [{ t: 'Save me the crust.', end: true }] },
    top6: { who: 'pavel', text: 'There is always more, up there. That is how it gets people. Sit. Eat. You are no use to me thin.', answers: [{ t: 'Thank you, Pavel.', end: true, do: [{ trust: 'pavel', n: 1 }] }] },

    bench1: { who: 'edda', text: 'I tested ears for nineteen years, Juna. Children, pilots, a man who heard his fridge through two walls. Come, look at my list. They scratch at the hatch at the same minutes every night.', answers: [
      { t: 'Minutes of what?', to: 'bench2' },
      { t: 'What do you want from me?', to: 'bench3' },
    ] },
    bench2: { who: 'edda', text: 'I do not know. That is the point. They rot, they do not see well, they do not plan. But something reaches them, and I think it is sound. I need one of them down here to ask.', answers: [
      { t: 'You want one of them in here?', to: 'bench3' },
    ] },
    bench3: { who: 'edda', text: 'In a pen, behind bars you welded yourself. Take the snare to the edge of the field; there is one that wanders alone. Lay it, step back, let it come to you. Then tie it, quickly.', answers: [
      { t: 'And if somebody gets hurt?', to: 'bench3b' },
      { t: 'I will bring you your patient.', end: true, do: [{ trust: 'edda', n: 1 }] },
    ] },
    bench3b: { who: 'edda', text: 'Then I was wrong and you may say so at my funeral. But we are being found, every night, and nobody here can tell me how.', answers: [{ t: 'One. I will bring you one.', end: true }] },
    bench4: { who: 'edda', text: 'So there is a pitch. One narrow little pitch, and it walks to it like a child to a window. Write the number down. Write it on your arm if you must.', answers: [
      { t: 'We can lead them away with this.', to: 'bench5' },
      { t: 'Why would the dead care about a tone?', to: 'bench6' },
    ] },
    bench5: { who: 'edda', text: 'I built three little boxes out of the museum\'s audio guides. Put one down, and whoever can hear it will go there for twenty seconds. Please do not stand beside it.', answers: [{ t: 'Boxes that call the dead. Wonderful.', end: true }] },
    bench6: { who: 'edda', text: 'Perhaps it is the last thing that still fits through. Not words, not faces. One note. I find that either very sad or very useful.', answers: [{ t: 'Let us make it useful.', to: 'bench5' }] },

    hatch1: { who: 'miriam', text: 'Twenty, maybe more. Tilo has the north, Ada the east, I am at the gate. There is wood if you want to close a gap, and your noise boxes, if you trust them.', answers: [
      { t: 'Where do you want me?', to: 'hatch2' },
      { t: 'Nobody gets down that ladder.', end: true },
    ] },
    hatch2: { who: 'miriam', text: 'Where it breaks. It always breaks somewhere. And Juna: if the yard falls, they climb down to the children. They can climb. Remember that.', answers: [{ t: 'Nobody gets down that ladder.', end: true }] },
    hatch3: { who: 'ada', text: 'I am fine. It is only the cough. Did you see them? They did not look at us, not at first. They looked at the ground. As if we were standing on something that belonged to them.', answers: [
      { t: 'Here. From the pharmacy.', if: 'has_medicine', end: true, do: [{ take: 'medicine' }, { set: 'adawell' }, { trust: 'tilo', n: 2 }] },
      { t: 'At the ground? Are you sure?', to: 'hatch4' },
      { t: 'Get some rest.', end: true },
    ] },
    hatch4: { who: 'ada', text: 'I look at them all day. I am sure. Tell the doctor, she likes things like that.', answers: [{ t: 'I will. Rest now.', end: true, do: [{ set: 'ground' }] }] },

    hear1: { who: 'edda', text: 'Calling them is easy. I want to send them away, and for that I need a cleaner machine. There is a hearing clinic on the western road. I worked there. Second room, the booth with the green door.', answers: [
      { t: 'Ada says they look at the ground.', if: 'ground', to: 'hear2' },
      { t: 'You worked there?', to: 'hear2b' },
      { t: 'I will get it.', end: true },
    ] },
    hear2: { who: 'edda', text: 'At the ground. Not at the hatch, not at people. Say that again, slowly, while I write it down. No. Go and get the amplifier. I need to think about the ground.', answers: [{ t: 'I will get it.', end: true, do: [{ trust: 'edda', n: 1 }] }] },
    hear2b: { who: 'edda', text: 'Eleven years. If you see a coat on the hook behind the door, leave it there, please.', answers: [{ t: 'I will get it.', end: true }] },
    hear3: { who: 'pavel', text: 'No further. My sister\'s girl sleeps one floor below that thing. You feed it noise and it throws itself against the bars, and you call it science.', answers: [
      { t: 'You are right. It ends today.', to: 'hear5', do: [{ set: 'stopped' }, { trust: 'pavel', n: 2 }, { trust: 'edda', n: -2 }] },
      { t: 'Two more trials, then it is gone.', to: 'hear4' },
      { t: 'You ate because I went up there. Trust me once more.', if: 'fed', end: true, do: [{ trust: 'pavel', n: 1 }] },
    ] },
    hear4: { who: 'pavel', text: 'Two. I can count, Juna. It is all I do here.', answers: [{ t: 'Two.', end: true }] },
    hear5: { who: 'pavel', text: 'Good. Then I will help you carry it up, and we will be decent about it.', answers: [{ t: 'Thank you.', end: true }] },
    hear6: { who: 'edda', text: 'The desk is off. The amplifier is off. Put your hand on this recorder and tell me why the needle still moves.', answers: [
      { t: 'Then the sound was never yours.', to: 'hear7' },
      { t: 'Something else in here is humming.', to: 'hear7' },
    ] },
    hear7: { who: 'edda', text: 'It comes up through the floor. Take the recorder down to the machines. Compare the number with the one on your arm. And, Juna, quietly. Until we know.', answers: [{ t: 'Quietly.', end: true }] },

    hum1: { who: 'henning', text: 'You have the recorder with you. So now you know which one it is.', answers: [
      { t: 'The fans. You knew?', to: 'hum2' },
      { t: 'You hesitated, that first night.', if: 'noticed', to: 'hum3' },
    ] },
    hum2: { who: 'henning', text: 'I knew the bearing was going. Since November it sings. I thought: an old fan, so what. Then they came, every night more. I did not want to put the two together. Without the fans there is no air for eleven people. What would you have said?', answers: [
      { t: 'The truth. In November.', end: true, do: [{ set: 'hard' }, { trust: 'henning', n: -1 }] },
      { t: 'I do not know. Help me now.', end: true, do: [{ set: 'soft' }, { trust: 'henning', n: 2 }] },
    ] },
    hum3: { who: 'henning', text: 'You saw that. I have been waiting four weeks for somebody to ask me a second time.', answers: [{ t: 'I am asking now.', to: 'hum2' }] },
    hum4: { who: 'miriam', text: 'You have a face like a closed road. What is it?', answers: [
      { t: 'The fans call them. Henning has known for weeks.', to: 'hum5', do: [{ set: 'toldall' }] },
      { t: 'The fans call them. We found out today.', to: 'hum6', do: [{ set: 'shielded' }, { trust: 'henning', n: 2 }] },
    ] },
    hum5: { who: 'miriam', text: 'Weeks. All right. I will not shout, there are children asleep. He will sit at the table tomorrow like everybody else, and he will look at us.', answers: [{ t: 'And then we decide.', end: true }] },
    hum6: { who: 'miriam', text: 'Today. Hm. I have driven teenagers for twenty years, Juna, I know what "today" sounds like. But I will take it. Tomorrow we decide.', answers: [{ t: 'Tomorrow.', end: true }] },

    quiet1: { who: 'miriam', text: 'So. The thing that keeps us alive is the thing that brings them. Everybody has said what they think. You repaired this place twice. What do we do?', answers: [
      { t: 'Switch it off. We walk out tonight, all of us.', to: 'quiet2', do: [{ set: 'off' }] },
      { t: 'Leave it running, louder. They come here, and we are gone.', to: 'quiet3', do: [{ set: 'loud' }] },
      { t: 'We stay. I can make the fans cancel their own sound.', if: ['alltrials', 'has_coil', 'has_amplifier'], to: 'quiet4', do: [{ set: 'stay' }] },
    ] },
    quiet2: { who: 'miriam', text: 'Through the snow, with one sound box between us and all of them. Good. I have had enough of ceilings.', answers: [{ t: 'Pack only what you can carry.', end: true }] },
    quiet3: { who: 'miriam', text: 'A lighthouse for the dead. And somebody has to hold the yard until it is loud enough. Good. The western road, then.', answers: [{ t: 'I will turn it up.', end: true }] },
    quiet4: { who: 'miriam', text: 'One sound to swallow another. Edda is nodding, so I suppose it is possible. How long do you need?', answers: [{ t: 'One night. Hold the yard.', end: true }] },
    quiet9: { who: 'edda', text: 'Do you hear that?', answers: [{ t: 'I do not hear anything.', to: 'quiet10' }] },
    quiet10: { who: 'edda', text: 'No. Neither do they.', answers: [{ t: 'Stand there a while, and listen to it.', end: true }] },
  },

  // What people say when there is nothing to settle; the last line whose flags fit.
  smalltalk: {
    edda: [{ t: 'Nineteen years of ears, and the dead are my best listeners.' }, { t: 'Say the number again. I like hearing it.', if: 'lure' }, { t: 'You closed my laboratory. I am still deciding whether you were right.', if: 'stopped' }],
    henning: [{ t: 'Mind your head on the pipes. That is what I told every school class.' }, { t: 'I oil the fans every night now. As if that helped.', if: 'power' }, { t: 'It is easier to breathe since you know.', if: 'soft' }],
    miriam: [{ t: 'Last stop, everybody out. I dream that every night.' }, { t: 'They sleep better when you are down here.', if: 'power' }],
    pavel: [{ t: 'Soup. Do not ask what kind.' }, { t: 'Bread! Real bread. Take a piece and say nothing.', if: 'fed' }],
    tilo: [{ t: 'Nothing moves. That is what worries me.' }, { t: 'She slept through the night. I owe you.', if: 'adawell' }],
    ada: [{ t: 'I can hit a fence post from here. Most days.' }, { t: 'Better. Really better this time.', if: 'adawell' }],
  },

  endings: [
    { id: 'walkers', title: 'Out of Earshot', if: 'off', text: 'The fans run down, and for the first time since November the silo is silent. Behind the ridge the snow lies untouched.', lines: [
      { t: 'Eleven people cross it, one behind the other, and nobody follows.' },
      { t: 'Ada walks in front. Her cough stayed behind with the winter.', if: 'adawell' },
      { t: 'Ada is carried for the last hour. Tilo does not let anybody else do it.', if: '!adawell' },
      { t: 'Pavel hands out bread without counting.', if: 'fed' },
      { t: 'Henning walks at the end and nobody speaks to him until morning.', if: 'toldall' },
      { t: 'Henning asks you once whether you will ever tell them. You say: tell whom what?', if: 'shielded' },
    ] },
    { id: 'lighthouse', title: 'The Lighthouse', if: 'loud', text: 'You can hear it from the bend in the road, a deep note under the snow. The fields move towards it.', lines: [
      { t: 'It will run as long as the diesel lasts. By then you will be far away.' },
      { t: 'Henning stayed to keep it running. He said somebody ought to look after the old thing, and that he had some weeks to make up for.', if: 'hard' },
      { t: 'Henning closed the hatch from the outside and was the last one on the road.', if: 'soft' },
      { t: 'Edda turns round at every bend to write down the time.' },
      { t: 'Ada counts them until she cannot see them any more. She does not cough once.', if: 'adawell' },
    ] },
    { id: 'silence', title: 'Quiet Hours', if: 'stay', text: 'The fans turn. The air is fresh. The recorder lies on the table, and the needle does not move.', lines: [
      { t: 'Outside they stand for an hour, like people who have forgotten why they came in. Then they go.' },
      { t: 'In March, Pavel asks for a second bakery sack and a garden.', if: 'fed' },
      { t: 'Ada paints a line on the yard wall for every night nobody came.', if: 'adawell' },
      { t: 'Henning gives tours again, for an audience of ten. He starts with the fans, and with November.', if: 'toldall' },
      { t: 'Only you and Henning know how long he had heard it.', if: 'shielded' },
    ] },
  ],
};
