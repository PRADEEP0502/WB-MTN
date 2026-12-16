'use strict';

// Prints every Todoist section and its ID. Run with: npm run sections

const { loadToken } = require('../src/config');
const { createTodoist } = require('../src/todoist');

async function main() {
    const todoist = createTodoist(loadToken());
    const [projects, sections] = await Promise.all([
        todoist.listProjects(),
        todoist.listSections(),
    ]);
    if (sections.length === 0) {
        console.log('No sections found. In Todoist, open a project and add one section per person.');
        return;
    }
    for (const project of projects) {
        const own = sections.filter((s) => s.project_id === project.id);
        if (own.length === 0) continue;
        console.log(`\nProject: ${project.name}`);
        for (const section of own) console.log(`   ${section.name}  ->  ${section.id}`);
    }
    console.log('\nCopy the IDs into config.json.');
}

main().catch((error) => {
    console.error('Error:', error.message);
    process.exitCode = 1;
});
