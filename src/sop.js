'use strict';

// SOP: the steps for one kind of work. The MD, GM, Admin or a TL writes them in
// the app (page SOPs). When a team member sends S for a task, the app shows the
// SOP that fits the task, and the task is completed in the app only when every
// step is ticked.

// Sample SOPs for the first start. Change them in the app.
const SAMPLE_SOPS = [
    {
        title: 'General work (sample)',
        keywords: '',
        steps: ['Wear gloves, shoes and safety glasses', 'Stop the machine and switch off the power before you touch it',
            'Find the problem and tell the TL what you found', 'Do the work', 'Clean the place and take back all tools',
            'Start the machine and check that it runs well'],
    },
    {
        title: 'Pump (sample)',
        keywords: 'pump, motor pump, dosing pump',
        steps: ['Switch off and lock the pump power', 'Close the inlet and outlet valves', 'Check the seal, bearing and coupling',
            'Change the damaged part', 'Open the valves and switch on', 'Check for leak, noise and pressure for 10 minutes'],
    },
    {
        title: 'Leak (sample)',
        keywords: 'leak, leaking, leakage, hose, pipe',
        steps: ['Close the valve before the leak', 'Let the pressure and heat go down', 'Change the gasket, hose or pipe part',
            'Tighten all joints', 'Open the valve slowly', 'Check that nothing leaks for 10 minutes'],
    },
    {
        title: 'Steam trap (sample)',
        keywords: 'steam trap, steam',
        steps: ['Close the steam valve and wait until it is cool', 'Open the trap and clean the strainer',
            'Change the trap if it is damaged', 'Close it with a new gasket', 'Open the steam slowly and check the condensate flow'],
    },
    {
        title: 'Motor and gearbox (sample)',
        keywords: 'motor, gearbox, gear box, bearing, belt, coupling',
        steps: ['Switch off and lock the power', 'Check the belt, coupling and bearing', 'Check the oil level of the gearbox',
            'Change or tighten the damaged part', 'Turn it by hand once', 'Start and check the current, noise and heat'],
    },
    {
        title: 'Padder and air cylinder (sample)',
        keywords: 'padder, air cylinder, cylinder, air regulator, regulator, dancing',
        steps: ['Stop the machine and let the air out', 'Check the air hose, regulator and cylinder', 'Change the damaged part',
            'Set the air pressure', 'Run the padder and check the pressure on both sides'],
    },
];

const words = (text) => String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// The keywords of an SOP: "pump, motor pump" -> ['pump', 'motor pump'].
const keywordsOf = (sop) => String(sop.keywords || '').split(',').map(words).filter(Boolean);

// The SOP that fits a task best: the most keyword words found in its text,
// machine and place. No keyword found: the SOP without keywords (general work).
function findSop(task, sops) {
    const text = ` ${words([task.task_text, task.machine, task.area].join(' '))} `;
    let best = null;
    let bestScore = 0;
    for (const sop of sops) {
        const score = keywordsOf(sop).filter((k) => text.includes(` ${k} `) || text.includes(` ${k}s `))
            .reduce((sum, k) => sum + k.split(' ').length, 0);
        if (score > bestScore) [best, bestScore] = [sop, score];
    }
    return best || sops.find((sop) => keywordsOf(sop).length === 0) || null;
}

// The steps written in the app, one on each line.
const stepsFrom = (text) => String(text || '').split(/\r?\n/).map((s) => s.replace(/^\s*(?:\d+[.)]|[-*•])\s*/, '').trim()).filter(Boolean).slice(0, 30);

module.exports = { SAMPLE_SOPS, findSop, keywordsOf, stepsFrom };
