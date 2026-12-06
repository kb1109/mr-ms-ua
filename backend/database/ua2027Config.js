/**
 * Authoritative configuration for Mr. & Ms. University of the Assumption 2027
 * Event Date: January 21, 2027 at 6:00 PM | UA Gymnasium
 */

const EVENT_INFO = {
  title: 'Mr. & Ms. UA 2027',
  fullTitle: 'Mr. & Ms. University of the Assumption 2027',
  institution: 'University of the Assumption',
  venue: 'University of the Assumption Gymnasium',
  dateTime: 'January 21, 2027 at 6:00 PM',
  tagline: 'Elegance · Confidence · Excellence'
};

const OFFICIAL_DEPARTMENTS = [
  'Junior High School',
  'Senior High School',
  'College of Accountancy',
  'School of Arts and Sciences',
  'School of Business and Public Administration',
  'School of Education',
  'College of Engineering and Architecture',
  'College of Information Technology, Computing, and Library Science',
  'College of Hospitality and Tourism Management',
  'College of Nursing and Pharmacy'
];

// Preliminary Segments = Pre-Pageant (50%) + Coronation Night (50%) = 100%
const DEFAULT_SEGMENTS_TEMPLATE = [
  // Pre-Pageant Segments (Manual judging, encoded prior to Coronation Night - 50% total)
  {
    name: 'Closed Door Interview',
    description: 'Pre-Pageant Segment (Encoded prior to Coronation Night). Evaluates depth of character, values, and communication.',
    weight_percent: 10.0,
    round_stage: 'pre_pageant',
    is_open: 0,
    criteria: [
      {
        name: 'Closed Door Interview',
        description: 'Pre-pageant panel interview score (encoded from manual judging sheets).',
        weight_percent: 100.0,
        min_score: 0.0,
        max_score: 100.0
      }
    ]
  },
  {
    name: 'Casual Wear',
    description: 'Pre-Pageant Segment (Encoded prior to Coronation Night). Evaluates everyday style, confidence, and carriage.',
    weight_percent: 10.0,
    round_stage: 'pre_pageant',
    is_open: 0,
    criteria: [
      {
        name: 'Casual Wear',
        description: 'Pre-pageant casual attire presentation and poise (encoded from manual sheets).',
        weight_percent: 100.0,
        min_score: 0.0,
        max_score: 100.0
      }
    ]
  },
  {
    name: 'Talent',
    description: 'Pre-Pageant Segment (Encoded prior to Coronation Night). Evaluates artistry, skill, mastery, and stage appeal.',
    weight_percent: 10.0,
    round_stage: 'pre_pageant',
    is_open: 0,
    criteria: [
      {
        name: 'Talent',
        description: 'Pre-pageant talent showcase performance (encoded from manual sheets).',
        weight_percent: 100.0,
        min_score: 0.0,
        max_score: 100.0
      }
    ]
  },
  {
    name: 'Beauty, Poise, and Overall Appearance (Pre-Pageant)',
    description: 'Pre-Pageant Segment (Encoded prior to Coronation Night). Evaluates overall physical poise, grooming, and presence.',
    weight_percent: 15.0,
    round_stage: 'pre_pageant',
    is_open: 0,
    criteria: [
      {
        name: 'Beauty, Poise, and Overall Appearance',
        description: 'Pre-pageant beauty, poise, and overall visual presentation (encoded from manual sheets).',
        weight_percent: 100.0,
        min_score: 0.0,
        max_score: 100.0
      }
    ]
  },
  {
    name: 'Decorum',
    description: 'Pre-Pageant Segment (Encoded prior to Coronation Night). Evaluates discipline, punctuality, attitude, and conduct.',
    weight_percent: 5.0,
    round_stage: 'pre_pageant',
    is_open: 0,
    criteria: [
      {
        name: 'Decorum',
        description: 'Pre-pageant conduct, courtesy, and discipline throughout pageant activities.',
        weight_percent: 100.0,
        min_score: 0.0,
        max_score: 100.0
      }
    ]
  },

  // Coronation Night Segments (Live judging via application - 50% total)
  {
    name: 'Summer Wear',
    description: 'Coronation Night Segment (15%). Evaluates confidence, physique, styling, and stage projection in summer attire.',
    weight_percent: 15.0,
    round_stage: 'coronation',
    is_open: 1,
    criteria: [
      {
        name: 'Summer Wear',
        description: 'Poise, styling, confidence, and stage presence in summer wear.',
        weight_percent: 100.0,
        min_score: 70.0,
        max_score: 100.0
      }
    ]
  },
  {
    name: 'Formal Wear',
    description: 'Coronation Night Segment (15%). Evaluates elegance, tailoring/fit, catwalk grace, and regal carriage.',
    weight_percent: 15.0,
    round_stage: 'coronation',
    is_open: 1,
    criteria: [
      {
        name: 'Formal Wear',
        description: 'Elegance of fit, styling, walk, and composure in formal attire.',
        weight_percent: 100.0,
        min_score: 70.0,
        max_score: 100.0
      }
    ]
  },
  {
    name: 'Beauty, Poise, and Overall Appearance (Coronation)',
    description: 'Coronation Night Segment (20%). Evaluates stage radiance, facial beauty/grooming, posture, and total presence.',
    weight_percent: 20.0,
    round_stage: 'coronation',
    is_open: 1,
    criteria: [
      {
        name: 'Beauty, Poise, and Overall Appearance',
        description: 'Overall beauty, poise, confidence, and stage presence on Coronation Night.',
        weight_percent: 100.0,
        min_score: 70.0,
        max_score: 100.0
      }
    ]
  },

  // Final Four Round: Question and Answer (Scores reset to zero - 100% independent)
  {
    name: 'Question and Answer (Final Four)',
    description: 'Final Four Round — All scores reset to zero (0). Evaluates the Top 4 candidates exclusively on Beauty (50%) and Wit (50%).',
    weight_percent: 100.0,
    round_stage: 'final_four',
    is_open: 1,
    criteria: [
      {
        name: 'Beauty',
        description: 'Poise, radiance, composure, and stage presence during the Final Q&A.',
        weight_percent: 50.0,
        min_score: 70.0,
        max_score: 100.0
      },
      {
        name: 'Wit',
        description: 'Intelligence, relevance, depth, clarity, and articulation of response.',
        weight_percent: 50.0,
        min_score: 70.0,
        max_score: 100.0
      }
    ]
  }
];

async function seedSegmentsForCategory(db, categoryId) {
  for (let segIdx = 0; segIdx < DEFAULT_SEGMENTS_TEMPLATE.length; segIdx++) {
    const segTpl = DEFAULT_SEGMENTS_TEMPLATE[segIdx];
    const segRes = await db.run(
      `INSERT INTO segments (category_id, name, description, weight_percent, display_order, is_active, is_open, round_stage)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
      categoryId,
      segTpl.name,
      segTpl.description,
      segTpl.weight_percent,
      segIdx + 1,
      segTpl.is_open,
      segTpl.round_stage
    );
    const segId = segRes.lastInsertRowid;

    for (let crIdx = 0; crIdx < segTpl.criteria.length; crIdx++) {
      const crTpl = segTpl.criteria[crIdx];
      await db.run(
        `INSERT INTO criteria (category_id, segment_id, name, description, weight_percent, min_score, max_score, display_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        categoryId,
        segId,
        crTpl.name,
        crTpl.description,
        crTpl.weight_percent,
        crTpl.min_score,
        crTpl.max_score,
        crIdx + 1
      );
    }
  }
}

module.exports = {
  EVENT_INFO,
  OFFICIAL_DEPARTMENTS,
  DEFAULT_SEGMENTS_TEMPLATE,
  seedSegmentsForCategory
};
