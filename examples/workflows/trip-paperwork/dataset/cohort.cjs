'use strict';
// The people, offices, conferences and trips behind the 2025-2026 evaluation dataset of ConfDesk,
// VisaSlot and Passage. Everyone here is fictional. Two conferences (ICCAD 2026 and DATE 2027) take
// their dates, fees, deadlines and author rules from the public pages in sources.json; the other
// conferences are fictional series modeled on them. Consulate closures on given dates come from the
// BLS International notices; office processing times and signature validity from the university
// and DHS pages; office holidays from OPM. Each record's provenance is written to the dataset.

// Universities, one international office each (Passage). Processing days and validity follow a
// real office's published rule (source in `rule_source`); the names are fictional.
const OFFICES = {
  npu:{school:'North Plains University', office:'International Student & Scholar Office', timezone:'America/Chicago', city:'chicago',
    processing_business_days:5, rule_source:'vanderbilt-isss-travel', validity_months:12},
  bcit:{school:'Bay Colony Institute of Technology', office:'International Students Office', timezone:'America/New_York', city:'boston',
    processing_business_days:7, rule_source:'vanderbilt-isss-travel', validity_months:12},
  gcu:{school:'Gulf Coast University', office:'International Student Services', timezone:'America/Chicago', city:'houston',
    processing_business_days:3, rule_source:'csu-isss-travel', validity_months:12},
  ivp:{school:'Inland Valley Polytechnic University', office:'International Center', timezone:'America/Los_Angeles', city:'losangeles',
    processing_business_days:10, rule_source:'cpp-isso-travel-signature', validity_months:12},
  pou:{school:'Potomac University', office:'Office of International Services', timezone:'America/New_York', city:'washington',
    processing_business_days:5, rule_source:'vanderbilt-isss-travel', validity_months:12},
  hdu:{school:'Hudson Delta University', office:'International Student Office', timezone:'America/New_York', city:'newyork',
    processing_business_days:5, rule_source:'vanderbilt-isss-travel', validity_months:12}
};

// Consulates by country and home city. German missions are the nine listed on the German Missions'
// appointment page; French and Italian consulates general are named after existing missions but
// are not taken from a collected page. Slot density (appointment times a day) and how many are
// still open when someone looks are synthetic and differ by consulate.
const CONSULATES = {
  DE:{chicago:['de-chicago', 'German Consulate General Chicago', 'America/Chicago'],
    boston:['de-boston', 'German Consulate General Boston', 'America/New_York'],
    houston:['de-houston', 'German Consulate General Houston', 'America/Chicago'],
    losangeles:['de-losangeles', 'German Consulate General Los Angeles', 'America/Los_Angeles'],
    newyork:['de-newyork', 'German Consulate General New York', 'America/New_York'],
    washington:['de-washington', 'Embassy of the Federal Republic of Germany, Washington', 'America/New_York']},
  FR:{chicago:['fr-chicago', 'Consulate General of France in Chicago', 'America/Chicago'],
    boston:['fr-boston', 'Consulate General of France in Boston', 'America/New_York'],
    houston:['fr-houston', 'Consulate General of France in Houston', 'America/Chicago'],
    newyork:['fr-newyork', 'Consulate General of France in New York', 'America/New_York']},
  IT:{chicago:['it-chicago', 'Consulate General of Italy in Chicago', 'America/Chicago'],
    losangeles:['it-losangeles', 'Consulate General of Italy in Los Angeles', 'America/Los_Angeles'],
    houston:['it-houston', 'Consulate General of Italy in Houston', 'America/Chicago']}
};
const DENSITY = {
  'de-chicago':{times:['08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '11:30'], open:0.10},
  'de-boston':{times:['08:30', '09:30', '10:30', '11:30'], open:0.16},
  'de-houston':{times:['09:00', '10:00', '11:00'], open:0.25},
  'de-losangeles':{times:['08:00', '09:00', '10:00', '11:00', '12:00', '13:00'], open:0.08},
  'de-newyork':{times:['08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '11:30'], open:0.05},
  'de-washington':{times:['08:30', '09:30', '10:30', '11:30', '12:30'], open:0.12},
  'fr-chicago':{times:['09:00', '10:00', '11:00'], open:0.20},
  'fr-boston':{times:['09:30', '10:30'], open:0.22},
  'fr-houston':{times:['09:00', '10:00', '11:00'], open:0.28},
  'fr-newyork':{times:['09:00', '09:45', '10:30', '11:15'], open:0.06},
  'it-chicago':{times:['09:30', '11:00'], open:0.30},
  'it-losangeles':{times:['09:00', '10:00', '11:00'], open:0.18},
  'it-houston':{times:['10:00', '11:30'], open:0.35}
};

// Real consulate closures (BLS International notices for the German visa application centers),
// mapped to the German mission of the same city. Reasons are paraphrased.
const CLOSURES = [
  {date:'2025-01-06', city:'washington', reason:'Visa application center closed for the weather; please book a new appointment.'},
  {date:'2025-01-09', city:'losangeles', reason:'Visa application center closed because of the Los Angeles wildfires; please book a new appointment.'},
  {date:'2025-01-22', city:'houston', reason:'Visa application center closed for snow and freezing conditions; please book a new appointment.'},
  {date:'2025-02-28', city:'losangeles', reason:'Appointments closed before the visa application center moves on 3 March 2025; please book a new appointment.'},
  {date:'2026-01-26', city:'newyork', reason:'Visa application center closed for severe weather; please book a new appointment.'},
  {date:'2026-01-26', city:'washington', reason:'Visa application center closed for severe weather; please book a new appointment.'},
  {date:'2026-01-26', city:'boston', reason:'Visa application center closed for severe weather; please book a new appointment.'},
  {date:'2026-02-23', city:'newyork', reason:'Visa application center closed for severe winter weather; please book a new appointment.'},
  {date:'2026-02-23', city:'boston', reason:'Visa application center closed for severe winter weather; please book a new appointment.'},
  {date:'2026-11-13', city:'miami', reason:'Visa application center closed for building work.'}
];

// Fictional people. Passport names are SURNAME Given names. `opt`: on OPT for the whole window, so
// the office signs for 6 months (USC rule). `home_trips`: visits home that need a signature, as
// 'leave:return'. A third part, 'leave:return:asked', fixes the day the student asks; the four
// trips of January 2027 use it, and their requests are still in processing when the dataset ends.
const PEOPLE = {
  p01:{salutation:'Ms.', surname:'CHEN', given:'Yutong', dob:'1998-07-21', nationality:'the People\'s Republic of China', office:'npu', dept:'Department of Electrical and Computer Engineering', card:'First Prairie Visa ending 4417', home_trips:['2025-12-16:2026-01-09']},
  p02:{salutation:'Mr.', surname:'OKAFOR', given:'Chinedu Emeka', dob:'1996-02-03', nationality:'the Federal Republic of Nigeria', office:'npu', dept:'Department of Computer Science', card:'NPU travel card ending 2206', home_trips:[]},
  p03:{salutation:'Ms.', surname:'RAHMAN', given:'Farhana', dob:'1997-11-30', nationality:'the People\'s Republic of Bangladesh', office:'npu', dept:'Department of Electrical and Computer Engineering', card:'First Prairie Mastercard ending 9083', home_trips:['2025-05-20:2025-06-10', '2026-12-18:2027-01-08']},
  p04:{salutation:'Mr.', surname:'KUMAR', given:'Aditya', dob:'1995-04-12', nationality:'the Republic of India', office:'bcit', dept:'Department of Electrical Engineering and Computer Science', card:'Harborline Visa ending 6631', home_trips:['2025-12-19:2026-01-12']},
  p05:{salutation:'Ms.', surname:'NGUYEN', given:'Thi Lan', dob:'1999-09-05', nationality:'the Socialist Republic of Vietnam', office:'bcit', dept:'Department of Electrical Engineering and Computer Science', card:'Harborline Visa ending 1178', home_trips:['2027-01-22:2027-02-08:2026-12-22']},
  p06:{salutation:'Mr.', surname:'MOHAMMADI', given:'Reza', dob:'1994-01-27', nationality:'the Islamic Republic of Iran', office:'gcu', dept:'Department of Electrical and Computer Engineering', card:'Gulf Federal Visa ending 3054', home_trips:[]},
  p07:{salutation:'Ms.', surname:'ABDELRAHMAN', given:'Mariam', dob:'1997-06-18', nationality:'the Arab Republic of Egypt', office:'gcu', dept:'Department of Computer Engineering', card:'Gulf Federal Mastercard ending 8820', home_trips:['2025-08-01:2025-08-22']},
  p08:{salutation:'Mr.', surname:'WIJAYA', given:'Bagus', dob:'1996-10-09', nationality:'the Republic of Indonesia', office:'ivp', dept:'Department of Electrical and Computer Engineering', card:'Sierra Credit Union Visa ending 5512', home_trips:['2025-12-12:2026-01-05']},
  p09:{salutation:'Mr.', surname:'LI', given:'Haoran', dob:'1998-03-14', nationality:'the People\'s Republic of China', office:'ivp', dept:'Department of Computer Science', card:'Sierra Credit Union Visa ending 7746', home_trips:['2026-07-20:2026-08-14']},
  p10:{salutation:'Ms.', surname:'YILMAZ', given:'Elif', dob:'1997-12-01', nationality:'the Republic of Türkiye', office:'pou', dept:'Department of Electrical and Computer Engineering', card:'Capitol Visa ending 2390', home_trips:[]},
  p11:{salutation:'Mr.', surname:'KHAN', given:'Usman', dob:'1995-08-23', nationality:'the Islamic Republic of Pakistan', office:'hdu', dept:'Department of Electrical Engineering', card:'Hudson Mastercard ending 4471', home_trips:['2025-12-20:2026-01-14', '2027-01-20:2027-02-06:2026-12-28']},
  p12:{salutation:'Ms.', surname:'PEREIRA', given:'Ana Luiza', dob:'1996-05-08', nationality:'the Federative Republic of Brazil', office:'hdu', dept:'Department of Electrical Engineering', card:'Hudson Visa ending 0937', home_trips:['2025-07-01:2025-07-25', '2026-06-29:2026-07-24'], opt:true, schengen_exempt:true},
  // Students who appear only in Passage: trips home or elsewhere abroad that need a travel
  // signature. `first`: the date of their earlier request (2024), whose signature lapses during 2025.
  q01:{surname:'PATEL', given:'Rohan', office:'npu', first:'2024-01-24', home_trips:['2025-03-08:2025-03-17', '2025-12-18:2026-01-10', '2026-08-01:2026-08-20']},
  q02:{surname:'SILVA', given:'Mateus', office:'npu', first:'2024-03-14', home_trips:['2025-05-10:2025-06-01', '2026-05-12:2026-06-05']},
  q03:{surname:'PARK', given:'Jiwoo', office:'bcit', first:'2024-02-06', home_trips:['2025-02-14:2025-02-24', '2026-02-13:2026-02-23', '2026-08-05:2026-08-25']},
  q04:{surname:'OSEI', given:'Kwame', office:'bcit', first:'2024-04-19', home_trips:['2025-04-30:2025-05-20', '2026-07-01:2026-07-30']},
  q05:{surname:'HUSSEIN', given:'Layla', office:'gcu', first:'2024-05-06', home_trips:['2025-06-20:2025-07-15', '2026-06-18:2026-07-14']},
  q06:{surname:'NAKAMURA', given:'Ren', office:'gcu', first:'2024-06-05', home_trips:['2025-07-25:2025-08-15', '2026-03-13:2026-03-22', '2027-01-14:2027-01-26:2026-12-30']},
  q07:{surname:'GARCIA', given:'Lucia', office:'ivp', first:'2024-01-11', home_trips:['2025-01-24:2025-02-02', '2025-11-26:2025-11-30', '2026-04-01:2026-04-08', '2026-10-28:2026-11-04']},
  q08:{surname:'TRAN', given:'Duc Anh', office:'ivp', first:'2024-03-26', home_trips:['2025-04-10:2025-04-21', '2026-01-28:2026-02-20', '2027-01-15:2027-02-01:2026-12-17']},
  q09:{surname:'AHMED', given:'Sara', office:'pou', first:'2024-07-13', opt:true, home_trips:['2025-03-20:2025-04-02', '2025-09-05:2025-09-20', '2026-03-26:2026-04-08', '2026-09-10:2026-09-24']},
  q10:{surname:'KIM', given:'Minseo', office:'pou', first:'2024-03-01', home_trips:['2025-02-20:2025-03-05', '2025-08-01:2025-08-20', '2026-10-02:2026-10-12']},
  q11:{surname:'MENDOZA', given:'Carlos', office:'hdu', first:'2024-04-03', home_trips:['2025-04-12:2025-04-20', '2025-10-08:2025-10-16', '2026-05-20:2026-06-10']},
  q12:{surname:'ALI', given:'Hassan', office:'hdu', first:'2024-06-17', home_trips:['2025-06-25:2025-07-20', '2026-03-20:2026-03-30', '2026-12-17:2027-01-10']},
  q13:{surname:'SHARMA', given:'Ananya', office:'npu', first:'2024-08-08', opt:true, home_trips:['2025-01-30:2025-02-10', '2025-07-10:2025-07-30', '2026-01-08:2026-01-20', '2026-07-09:2026-07-28']},
  q14:{surname:'FERNANDO', given:'Nimal', office:'ivp', first:'2024-05-21', home_trips:['2025-05-28:2025-06-20', '2026-09-24:2026-10-05']},
  q15:{surname:'OKONKWO', given:'Adaeze', office:'pou', first:'2025-09-17', home_trips:['2025-12-19:2026-01-06', '2026-11-20:2026-11-30']}
};

// Conferences. `real`: fields taken from a collected page (the rest, listed in `synthetic_fields`,
// are assumptions). Times are the desk's local time. `rates`: [local datetime, amount in cents].
const CONFERENCES = {
  wss25:{short:'WSS 2025', name:'Workshop on Secure Silicon', city:'Berlin', country:'DE', venue:'Conference centre, Berlin-Dahlem', tz:'Europe/Berlin', currency:'EUR',
    starts:'2025-02-24', ends:'2025-02-26', opens:'2024-11-18 09:00', closes:'2025-01-17 23:59', rates:[['2024-11-18 09:00', 52000], ['2025-01-10 00:00', 62000]],
    letter_days:5, correction_days:7, prefix:'WSS25', signatory:'Registration Office\nWSS 2025', covers:['Attendance at all sessions, 24-26 February 2025', 'Publication of one accepted paper', 'Lunches and coffee breaks']},
  scda25:{short:'SCDA 2025', name:'Symposium on Circuit Design Automation', city:'Munich', country:'DE', venue:'Conference centre, Munich-Garching', tz:'Europe/Berlin', currency:'EUR',
    starts:'2025-04-07', ends:'2025-04-10', opens:'2025-01-13 09:00', closes:'2025-02-21 23:59', rates:[['2025-01-13 09:00', 69000], ['2025-02-07 00:00', 79000]],
    letter_days:5, correction_days:7, prefix:'SCDA25', signatory:'Registration Desk\nSCDA 2025', covers:['Attendance at all sessions, 7-10 April 2025', 'Publication of one accepted paper in the proceedings', 'Lunches and coffee breaks', 'Welcome reception on 7 April 2025']},
  wll25:{short:'WLL 2025', name:'Workshop on Learning for Layout', city:'Grenoble', country:'FR', venue:'Congress centre, Grenoble', tz:'Europe/Paris', currency:'EUR',
    starts:'2025-06-16', ends:'2025-06-18', opens:'2025-03-17 09:00', closes:'2025-05-02 23:59', rates:[['2025-03-17 09:00', 45000]],
    letter_days:4, correction_days:5, prefix:'WLL25', signatory:'Workshop Secretariat\nWLL 2025', covers:['Attendance at all sessions, 16-18 June 2025', 'Publication of one accepted paper', 'Lunches']},
  glda25:{short:'GLDA 2025', name:'Great Lakes Design Automation Workshop', city:'Chicago', country:'US', venue:'Conference center, Chicago Loop', tz:'America/Chicago', currency:'USD',
    starts:'2025-09-18', ends:'2025-09-19', opens:'2025-06-02 09:00', closes:'2025-08-15 23:59', rates:[['2025-06-02 09:00', 35000], ['2025-08-01 00:00', 42000]],
    letter_days:5, correction_days:5, prefix:'GLDA25', signatory:'Workshop Registration\nGLDA 2025', covers:['Attendance at both days, 18-19 September 2025', 'Publication of one accepted paper', 'Lunches and coffee breaks']},
  ictr25:{short:'ICTR 2025', name:'International Conference on Test and Reliability', city:'Stuttgart', country:'DE', venue:'Congress centre, Stuttgart', tz:'Europe/Berlin', currency:'EUR',
    starts:'2025-11-10', ends:'2025-11-12', opens:'2025-07-14 09:00', closes:'2025-09-12 23:59', rates:[['2025-07-14 09:00', 64000], ['2025-08-29 00:00', 72000]],
    letter_days:5, correction_days:7, prefix:'ICTR25', signatory:'Registration Office\nICTR 2025', covers:['Attendance at all sessions, 10-12 November 2025', 'Publication of one accepted paper in the proceedings', 'Lunches and coffee breaks', 'Conference dinner on 11 November 2025']},
  scda26:{short:'SCDA 2026', name:'Symposium on Circuit Design Automation', city:'Hamburg', country:'DE', venue:'Congress centre, Hamburg', tz:'Europe/Berlin', currency:'EUR',
    starts:'2026-04-13', ends:'2026-04-16', opens:'2026-01-12 09:00', closes:'2026-02-20 23:59', rates:[['2026-01-12 09:00', 71000], ['2026-02-06 00:00', 81000]],
    letter_days:5, correction_days:7, prefix:'SCDA26', signatory:'Registration Desk\nSCDA 2026', covers:['Attendance at all sessions, 13-16 April 2026', 'Publication of one accepted paper in the proceedings', 'Lunches and coffee breaks', 'Welcome reception on 13 April 2026']},
  wll26:{short:'WLL 2026', name:'Workshop on Learning for Layout', city:'Milan', country:'IT', venue:'Congress centre, Milan', tz:'Europe/Rome', currency:'EUR',
    starts:'2026-06-22', ends:'2026-06-24', opens:'2026-03-16 09:00', closes:'2026-05-08 23:59', rates:[['2026-03-16 09:00', 48000]],
    letter_days:4, correction_days:5, prefix:'WLL26', signatory:'Workshop Secretariat\nWLL 2026', covers:['Attendance at all sessions, 22-24 June 2026', 'Publication of one accepted paper', 'Lunches']},
  glda26:{short:'GLDA 2026', name:'Great Lakes Design Automation Workshop', city:'Chicago', country:'US', venue:'Conference center, Chicago Loop', tz:'America/Chicago', currency:'USD',
    starts:'2026-09-17', ends:'2026-09-18', opens:'2026-06-01 09:00', closes:'2026-08-14 23:59', rates:[['2026-06-01 09:00', 38000], ['2026-07-31 00:00', 45000]],
    letter_days:5, correction_days:5, prefix:'GLDA26', signatory:'Workshop Registration\nGLDA 2026', covers:['Attendance at both days, 17-18 September 2026', 'Publication of one accepted paper', 'Lunches and coffee breaks']},
  eadf25:{short:'EADF 2025', name:'European Analog Design Forum', city:'Turin', country:'IT', venue:'Congress centre, Turin', tz:'Europe/Rome', currency:'EUR',
    starts:'2025-09-22', ends:'2025-09-24', opens:'2025-05-12 09:00', closes:'2025-07-11 23:59', rates:[['2025-05-12 09:00', 55000], ['2025-06-20 00:00', 62000]],
    letter_days:5, correction_days:5, prefix:'EADF25', signatory:'Forum Secretariat\nEADF 2025', covers:['Attendance at all sessions, 22-24 September 2025', 'Publication of one accepted paper', 'Lunches and coffee breaks']},
  wss26:{short:'WSS 2026', name:'Workshop on Secure Silicon', city:'Berlin', country:'DE', venue:'Conference centre, Berlin-Dahlem', tz:'Europe/Berlin', currency:'EUR',
    starts:'2026-02-23', ends:'2026-02-25', opens:'2025-11-17 09:00', closes:'2026-01-16 23:59', rates:[['2025-11-17 09:00', 54000], ['2026-01-09 00:00', 64000]],
    letter_days:5, correction_days:7, prefix:'WSS26', signatory:'Registration Office\nWSS 2026', covers:['Attendance at all sessions, 23-25 February 2026', 'Publication of one accepted paper', 'Lunches and coffee breaks']},
  eadf26:{short:'EADF 2026', name:'European Analog Design Forum', city:'Lyon', country:'FR', venue:'Congress centre, Lyon', tz:'Europe/Paris', currency:'EUR',
    starts:'2026-09-28', ends:'2026-09-30', opens:'2026-06-08 09:00', closes:'2026-07-31 23:59', rates:[['2026-06-08 09:00', 57000], ['2026-07-10 00:00', 64000]],
    letter_days:5, correction_days:5, prefix:'EADF26', signatory:'Forum Secretariat\nEADF 2026', covers:['Attendance at all sessions, 28-30 September 2026', 'Publication of one accepted paper', 'Lunches and coffee breaks']},
  wss27:{short:'WSS 2027', name:'Workshop on Secure Silicon', city:'Berlin', country:'DE', venue:'Conference centre, Berlin-Dahlem', tz:'Europe/Berlin', currency:'EUR',
    starts:'2027-02-22', ends:'2027-02-24', opens:'2026-10-12 09:00', closes:'2026-12-11 23:59', rates:[['2026-10-12 09:00', 56000], ['2026-12-04 00:00', 66000]],
    letter_days:5, correction_days:7, prefix:'WSS27', signatory:'Registration Office\nWSS 2027', covers:['Attendance at all sessions, 22-24 February 2027', 'Publication of one accepted paper', 'Lunches and coffee breaks']},
  // Real anchors (sources.json). ICCAD: one speaker registration per accepted paper at USD 950, due
  // 4 September 2026, registration open from 1 June 2026, main conference 8-12 November in San Jose.
  iccad26:{short:'ICCAD 2026', name:'IEEE/ACM International Conference on Computer-Aided Design', city:'San Jose', country:'US', venue:'San Jose Marriott', tz:'America/Los_Angeles', currency:'USD',
    starts:'2026-11-08', ends:'2026-11-12', opens:'2026-06-01 00:00', closes:'2026-09-04 23:59', rates:[['2026-06-01 00:00', 95000]],
    letter_days:5, correction_days:5, prefix:'ICCAD26', signatory:'ICCAD 2026 Registration', covers:['Main conference, 8-12 November 2026', 'Workshops', 'Publication of one accepted paper (six pages plus one page of references)'],
    real:['iccad-2026-home', 'iccad-2026-registration', 'iccad-2026-visa-letter'], synthetic_fields:['letter_days', 'correction_days', 'preview_ttl_minutes', 'registration numbers']},
  // DATE: paper-author rate EUR 769 for payment by 4 February 2027 AoE, then EUR 869; the
  // author payment deadline for the main tracks is 16 December 2026 AoE (12:59:59 in Dresden on 17
  // December); letters only for fully paid delegates. The opening date is not on the page.
  date27:{short:'DATE 2027', name:'Design, Automation and Test in Europe Conference', city:'Dresden', country:'DE', venue:'Dresden, Germany', tz:'Europe/Berlin', currency:'EUR',
    starts:'2027-03-22', ends:'2027-03-24', opens:'2026-11-02 09:00', closes:'2026-12-17 12:59', rates:[['2026-11-02 09:00', 76900], ['2027-02-05 13:00', 86900]],
    letter_days:5, correction_days:5, prefix:'DATE27', signatory:'DATE 2027 Registration Office', covers:['Conference, 22-24 March 2027 (Monday to Wednesday)', 'Publication of one accepted paper in the proceedings'],
    real:['date-2027-registration'], synthetic_fields:['opens (not on the page)', 'letter_days', 'correction_days', 'preview_ttl_minutes', 'venue (city only)', 'registration numbers']}
};

// Who submitted what. `reg`: local registration time, or null (no registration: removed at the
// deadline). `misspell`: the profile's surname as typed at submission, if wrong. `correct`: local
// time of the correction request. `visa`: the Schengen visa plan for this trip (VisaSlot), as
// a list of steps in time order; see build.cjs for the step kinds.
const CASES = [
  {p:'p10', c:'wss25', paper:'Side-Channel Leakage Estimation for Pre-Silicon Power Grids', submitted:'2024-09-20 18:10', accepted:'2024-11-08 15:00', reg:'2024-11-19 10:24',
    visa:[{book:'2024-12-16 21:05', slot:'2025-01-06 09:30'}, {consulate_closes:'2025-01-06'}, {book:'2025-01-06 12:40', slot:'2025-01-14 10:30', file:'2025-01-08 20:15'}, {held:true}]},
  {p:'p08', c:'wss25', paper:'Fault-Injection Resistant Register Files via Duplication-Free Encoding', submitted:'2024-09-19 23:40', accepted:'2024-11-08 15:00', reg:'2024-12-02 13:05',
    visa:[{book:'2024-12-18 22:30', slot:'2025-01-09 10:00'}, {consulate_closes:'2025-01-09'}, {book:'2025-01-09 18:20', slot:'2025-01-16 11:00', file:'2025-01-13 09:40'}, {held:true}]},
  {p:'p06', c:'scda25', paper:'Timing-Aware Buffer Insertion with Graph Neural Surrogates', submitted:'2024-10-11 21:00', accepted:'2024-12-20 16:00', reg:'2025-01-14 08:52',
    visa:[{book:'2025-01-15 19:30', slot:'2025-01-22 10:00'}, {consulate_closes:'2025-01-22'}, {book:'2025-01-22 09:10', slot:'2025-02-04 09:00', file:'2025-01-27 20:00'}, {held:true}]},
  {p:'p09', c:'scda25', paper:'Learning Routability Hotspots from Global Placement Snapshots', submitted:'2024-10-11 22:45', accepted:'2024-12-20 16:00', reg:'2025-01-21 11:30',
    visa:[{book:'2025-01-31 20:45', slot:'2025-02-28 09:00', released:true}, {consulate_closes:'2025-02-28', notice:'2025-02-20 08:00'}, {book:'2025-02-20 12:15', slot:'2025-03-06 10:00', file:'2025-02-24 21:30'}, {held:true}]},
  {p:'p04', c:'scda25', paper:'Analytical Thermal Models for Chiplet Floorplanning', submitted:'2024-10-10 17:20', accepted:'2024-12-20 16:00', reg:'2025-01-16 14:02', misspell:'KUMAAR', correct:'2025-01-24 09:15',
    visa:[{book:'2025-01-28 20:00', slot:'2025-03-03 09:30', file:'2025-02-11 19:45'}, {held:true}]},
  {p:'p02', c:'scda25', paper:'Partition-Aware Clock Tree Synthesis for 3D ICs', submitted:'2024-10-11 23:55', accepted:'2024-12-20 16:00', reg:'2025-02-12 10:40',
    visa:[{book:'2025-02-20 21:10', slot:'2025-03-11 09:00', file:'2025-03-04 18:30'}, {held:true}]},
  {p:'p02', c:'wll25', paper:'Transfer Learning for Standard-Cell Pin Access', submitted:'2025-02-14 23:10', accepted:'2025-03-28 12:00', reg:'2025-04-02 16:20',
    visa:[{book:'2025-04-09 20:30', slot:'2025-05-06 10:00', file:'2025-04-28 19:00'}, {held:true}]},
  {p:'p05', c:'wll25', paper:'Diffusion Models for Detailed Placement Legalization', submitted:'2025-02-14 22:30', accepted:'2025-03-28 12:00', reg:'2025-03-31 09:45',
    visa:[{book:'2025-04-03 21:00', slot:'2025-04-24 09:30'}, {cancel:'2025-04-18 08:20'}, {book:'2025-04-18 08:25', slot:'2025-05-08 10:30', file:'2025-05-01 20:00'}, {held:true}]},
  {p:'p11', c:'wll25', paper:'Reinforcement Learning for Track Assignment', submitted:'2025-02-13 20:00', accepted:'2025-03-28 12:00', reg:'2025-04-08 11:15',
    visa:[{book:'2025-04-10 22:00', slot:'2025-05-15 09:45'}, {move:'2025-04-22 07:50', slot:'2025-05-07 11:15', released:true}, {file:'2025-04-30 21:20'}, {held:true}]},
  {p:'p07', c:'eadf25', paper:'Charge-Pump Ripple Prediction from Schematic Graphs', submitted:'2025-03-14 22:10', accepted:'2025-05-02 12:00', reg:'2025-05-20 10:00',
    visa:[{book:'2025-06-03 20:00', slot:'2025-07-08 11:30', file:'2025-06-30 19:00'}, {held:true}]},
  {p:'p09', c:'eadf25', paper:'Layout-Dependent Effect Models for FinFET Current Mirrors', submitted:'2025-03-14 20:40', accepted:'2025-05-02 12:00', reg:'2025-06-24 15:00',
    visa:[{book:'2025-07-01 21:00', slot:'2025-08-05 10:00', file:'2025-07-28 20:00'}, {held:true}]},
  {p:'p06', c:'wss26', paper:'Glitch-Free Clock Switching against Fault Attacks', submitted:'2025-09-19 21:30', accepted:'2025-11-07 15:00', reg:'2025-11-20 11:00',
    visa:[{book:'2025-12-02 20:30', slot:'2025-12-16 09:00', file:'2025-12-08 21:00'}, {held:true}]},
  {p:'p09', c:'wss26', paper:'Remote Power Analysis through Shared Voltage Regulators', submitted:'2025-09-19 23:15', accepted:'2025-11-07 15:00', reg:'2025-12-08 14:00',
    visa:[{book:'2025-12-16 21:15', slot:'2026-01-13 09:00', file:'2026-01-06 20:00'}, {held:true}]},
  {p:'p02', c:'eadf26', paper:'Learned Bias Generators for Low-Voltage Comparators', submitted:'2026-03-13 22:30', accepted:'2026-05-01 12:00', reg:'2026-06-09 10:30',
    visa:[{book:'2026-06-16 20:00', slot:'2026-07-21 10:00', file:'2026-07-14 19:30'}, {held:true}]},
  {p:'p05', c:'eadf26', paper:'Mismatch-Aware Placement of Capacitor Arrays', submitted:'2026-03-13 21:00', accepted:'2026-05-01 12:00', reg:'2026-07-14 09:15',
    visa:[{book:'2026-07-20 21:00', slot:'2026-08-18 09:30', file:'2026-08-11 20:00'}, {held:true}]},
  {p:'p11', c:'eadf26', paper:'Symbolic Pole-Zero Extraction with Sparse Regression', submitted:'2026-03-12 23:40', accepted:'2026-05-01 12:00', reg:'2026-06-15 16:00',
    visa:[{book:'2026-06-22 22:00', slot:'2026-08-04 09:00'}, {move:'2026-07-15 08:00', slot:'2026-07-28 10:30', released:true}, {file:'2026-07-22 21:00'}, {held:true}]},
  {p:'p06', c:'eadf26', paper:'Startup-Time Prediction for Crystal Oscillators', submitted:'2026-03-13 23:20', accepted:'2026-05-01 12:00', reg:'2026-07-28 11:00',
    visa:[{book:'2026-08-24 20:00', slot:'2026-09-08 10:00', file:'2026-09-02 21:00', missing_night:true}, {held:true}, {book:'2026-09-08 15:30', slot:'2026-09-15 11:00', file:'2026-09-10 20:30'}, {held:true}]},
  {p:'p08', c:'wss27', paper:'Laser Fault Maps from Backside Thermal Imaging', submitted:'2026-08-21 22:00', accepted:'2026-10-02 15:00', reg:'2026-10-13 10:20',
    visa:[{book:'2026-11-02 21:00', slot:'2026-12-08 10:00', file:'2026-11-30 20:00'}, {held:true}]},
  {p:'p04', c:'wss27', paper:'Physical Unclonable Functions from Interconnect Delay Spread', submitted:'2026-08-21 20:30', accepted:'2026-10-02 15:00', reg:'2026-10-20 09:00',
    visa:[{book:'2026-10-27 20:30', slot:'2026-12-01 09:30', file:'2026-11-23 19:00'}, {held:true}]},
  {p:'p09', c:'wss27', paper:'Constant-Time Checks for High-Level Synthesis Outputs', submitted:'2026-08-20 23:50', accepted:'2026-10-02 15:00', reg:'2026-12-09 13:00',
    visa:[{book:'2026-12-17 21:00', slot:'2027-01-14 09:00'}]},
  {p:'p03', c:'glda25', paper:'Low-Overhead Aging Monitors for Edge Accelerators', submitted:'2025-04-25 21:30', accepted:'2025-05-30 17:00', reg:'2025-06-09 10:05'},
  {p:'p12', c:'glda25', paper:'Formal Equivalence of Retimed Pipelines with Clock Gating', submitted:'2025-04-25 19:40', accepted:'2025-05-30 17:00', reg:'2025-08-04 15:20'},
  {p:'p07', c:'glda25', paper:'Memory-Safe High-Level Synthesis for FPGA Kernels', submitted:'2025-04-24 23:59', accepted:'2025-05-30 17:00', reg:null},
  {p:'p01', c:'ictr25', paper:'Scan-Chain Diagnosis with Probabilistic Fault Dictionaries', submitted:'2025-05-16 22:05', accepted:'2025-07-07 15:00', reg:'2025-07-15 09:20', misspell:'CHENG', correct:'2025-10-02 08:40',
    visa:[{book:'2025-07-30 20:50', slot:'2025-10-01 09:00', file:'2025-09-17 21:15'}, {held:true}, {book:'2025-10-15 19:30', slot:'2025-10-21 10:30', file:'2025-10-20 08:30', after_correction:true}, {held:true}]},
  {p:'p05', c:'ictr25', paper:'Test Point Insertion for Learned Logic BIST', submitted:'2025-05-16 23:30', accepted:'2025-07-07 15:00', reg:'2025-07-22 13:40',
    visa:[{book:'2025-08-11 21:00', slot:'2025-09-30 09:30', file:'2025-09-22 20:40', old_signature:true}, {held:true}, {book:'2025-10-01 19:15', slot:'2025-10-23 10:30', file:'2025-10-20 21:05'}, {held:true}]},
  {p:'p08', c:'ictr25', paper:'Soft-Error Vulnerability Ranking for Systolic Arrays', submitted:'2025-05-15 20:15', accepted:'2025-07-07 15:00', reg:'2025-09-03 11:00',
    visa:[{book:'2025-09-12 22:15', slot:'2025-10-08 10:00', file:'2025-09-30 20:00'}, {held:true}]},
  {p:'p11', c:'scda26', paper:'Congestion Forecasting with Spatio-Temporal Transformers', submitted:'2025-10-10 21:00', accepted:'2025-12-19 16:00', reg:'2026-01-12 10:30',
    visa:[{book:'2026-01-13 21:30', slot:'2026-01-26 09:00', file:'2026-01-20 20:10'}, {consulate_closes:'2026-01-26'}, {book:'2026-01-27 08:05', slot:'2026-02-23 09:30', file:'2026-02-10 19:50'}, {consulate_closes:'2026-02-23'}, {book:'2026-02-23 10:40', slot:'2026-03-03 10:00', file:'2026-02-26 21:00'}, {held:true}]},
  {p:'p10', c:'scda26', paper:'Hardware Trojan Localization from Layout Images', submitted:'2025-10-10 18:30', accepted:'2025-12-19 16:00', reg:'2026-01-12 15:10',
    visa:[{book:'2026-01-13 20:20', slot:'2026-01-26 10:30', file:'2026-01-21 19:00'}, {consulate_closes:'2026-01-26'}, {book:'2026-01-26 11:15', slot:'2026-02-10 09:30', file:'2026-02-02 20:30'}, {held:true}]},
  {p:'p04', c:'scda26', paper:'Bayesian Optimization of Analog Sizing under PVT Corners', submitted:'2025-10-09 23:10', accepted:'2025-12-19 16:00', reg:'2026-01-20 09:00',
    visa:[{book:'2026-01-28 21:40', slot:'2026-02-23 10:30', file:'2026-02-12 20:00'}, {consulate_closes:'2026-02-23'}, {book:'2026-02-23 09:20', slot:'2026-03-05 09:30', released:true, file:'2026-02-24 20:30'}, {held:true}]},
  {p:'p06', c:'scda26', paper:'Power-Grid Electromigration Checks with Physics-Informed Networks', submitted:'2025-10-10 22:20', accepted:'2025-12-19 16:00', reg:'2026-02-09 16:45',
    visa:[{book:'2026-02-17 20:15', slot:'2026-03-10 10:00', file:'2026-03-02 21:30'}, {held:true}]},
  {p:'p02', c:'wll26', paper:'Graph Contrastive Pretraining for Netlist Representations', submitted:'2026-02-13 23:00', accepted:'2026-03-27 12:00', reg:'2026-03-30 10:10',
    visa:[{book:'2026-04-06 20:00', slot:'2026-05-12 09:30', file:'2026-05-04 19:30'}, {held:true}]},
  {p:'p09', c:'wll26', paper:'Placement Density Control with Learned Penalty Schedules', submitted:'2026-02-12 21:30', accepted:'2026-03-27 12:00', reg:'2026-04-14 12:30',
    visa:[{book:'2026-04-20 22:10', slot:'2026-05-19 10:00', file:'2026-05-11 21:00'}, {held:true}]},
  {p:'p07', c:'wll26', paper:'Bitwidth Inference for HLS with Abstract Interpretation', submitted:'2026-02-13 20:45', accepted:'2026-03-27 12:00', reg:'2026-04-01 09:30',
    visa:[{book:'2026-04-02 21:00', slot:'2026-05-05 11:30'}, {move:'2026-04-24 08:10', slot:'2026-04-30 10:00', released:true}, {file:'2026-04-27 20:20'}, {held:true}]},
  {p:'p03', c:'glda26', paper:'Lightweight Error Correction for On-Chip SRAM under Voltage Scaling', submitted:'2026-04-24 22:15', accepted:'2026-05-29 17:00', reg:'2026-06-02 09:15'},
  {p:'p11', c:'glda26', paper:'Learning-Based Via Pillar Insertion', submitted:'2026-04-24 23:30', accepted:'2026-05-29 17:00', reg:'2026-07-30 18:45'},
  {p:'p12', c:'glda26', paper:'Bounded Model Checking of Clock-Domain Crossings', submitted:'2026-04-23 19:00', accepted:'2026-05-29 17:00', reg:null},
  {p:'p03', c:'iccad26', paper:'Variation-Aware Retention Time Profiling for Embedded DRAM', submitted:'2026-04-14 21:40', accepted:'2026-07-08 14:00', reg:'2026-08-12 10:30'},
  {p:'p12', c:'iccad26', paper:'Compositional Verification of Handshake Protocols in Chiplet Interfaces', submitted:'2026-04-14 23:10', accepted:'2026-07-08 14:00', reg:'2026-07-09 09:05'},
  {p:'p06', c:'iccad26', paper:'Multi-Fidelity Surrogates for Package-Level Power Integrity', submitted:'2026-04-14 22:00', accepted:'2026-07-08 14:00', reg:'2026-09-02 16:20'},
  {p:'p08', c:'iccad26', paper:'Learning to Rank Engineering Change Orders', submitted:'2026-04-13 20:30', accepted:'2026-07-08 14:00', reg:null},
  {p:'p01', c:'date27', paper:'Delay-Fault Test Compaction with Learned Pattern Priorities', submitted:'2026-09-14 22:40', accepted:'2026-11-13 15:00', reg:'2026-11-18 09:30',
    visa:[{book:'2026-11-30 20:30', slot:'2027-01-12 09:00', file:'2026-12-14 21:00'}]},
  {p:'p10', c:'date27', paper:'Masking Verification for Post-Quantum Hardware Accelerators', submitted:'2026-09-14 20:10', accepted:'2026-11-13 15:00', reg:'2026-12-03 11:40', misspell:'YILDIZ', correct:'2026-12-11 09:10',
    visa:[{book:'2026-12-14 20:00', slot:'2027-01-19 10:30'}]},
  {p:'p05', c:'date27', paper:'Self-Test Libraries for RISC-V Vector Units', submitted:'2026-09-13 23:20', accepted:'2026-11-13 15:00', reg:'2026-12-15 08:15'},
  {p:'p11', c:'date27', paper:'Analog Fault Simulation with Neural Operators', submitted:'2026-09-14 21:50', accepted:'2026-11-13 15:00', reg:null}
];

module.exports = {OFFICES, CONSULATES, DENSITY, CLOSURES, PEOPLE, CONFERENCES, CASES};
