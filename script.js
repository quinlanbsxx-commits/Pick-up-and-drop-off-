/**
 * script.js
 * Core API Client (Google Apps Script + Local Demo Mode), Shared UI Shell,
 * Document Modal, File Viewer & Thai Date/Export Utilities
 */

(function (global) {
  'use strict';

  // หาก Deploy Google Apps Script Web App แล้ว สามารถใส่ URL ที่นี่หรือตั้งค่าผ่านหน้า "ตั้งค่าระบบ"
  var DEFAULT_GAS_URL = '';

  var STORAGE_KEYS = {
    GAS_URL: 'doc_registry_gas_url',
    DEMO_DB: 'doc_registry_demo_db_v1'
  };

  var THAI_MONTHS_FULL = [
    'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
    'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'
  ];

  var THAI_MONTHS_SHORT = [
    'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
    'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
  ];

  var STATUS_OPTIONS = ['รอดำเนินการ', 'กำลังดำเนินการ', 'เสร็จสิ้น', 'จัดเก็บแล้ว'];

  var pendingUploads = [];
  var existingAttachments = [];

  // =========================================================================
  // 1. Utility Functions
  // =========================================================================

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatThaiDate(dateStr) {
    if (!dateStr) return '-';
    var m = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return escapeHtml(dateStr);
    var year = parseInt(m[1], 10);
    var yearBE = year < 2400 ? year + 543 : year;
    var monthIdx = parseInt(m[2], 10) - 1;
    var day = parseInt(m[3], 10);
    return day + ' ' + (THAI_MONTHS_SHORT[monthIdx] || m[2]) + ' ' + yearBE;
  }

  function formatThaiDateTime(isoStr) {
    if (!isoStr) return '-';
    var d = new Date(isoStr);
    if (isNaN(d.getTime())) return escapeHtml(isoStr);
    var day = d.getDate();
    var month = THAI_MONTHS_SHORT[d.getMonth()];
    var yearBE = d.getFullYear() + 543;
    var hh = ('0' + d.getHours()).slice(-2);
    var mm = ('0' + d.getMinutes()).slice(-2);
    return day + ' ' + month + ' ' + yearBE + ' ' + hh + ':' + mm + ' น.';
  }

  function todayIso() {
    var d = new Date();
    var y = d.getFullYear();
    var m = ('0' + (d.getMonth() + 1)).slice(-2);
    var day = ('0' + d.getDate()).slice(-2);
    return y + '-' + m + '-' + day;
  }

  function getStatusBadge(status) {
    var s = String(status || 'รอดำเนินการ');
    var cls = 'badge-pending';
    if (s === 'กำลังดำเนินการ') cls = 'badge-progress';
    else if (s === 'เสร็จสิ้น') cls = 'badge-done';
    else if (s === 'จัดเก็บแล้ว') cls = 'badge-archived';
    return '<span class="badge ' + cls + '">' + escapeHtml(s) + '</span>';
  }

  function parseFileUrls(fileUrlField) {
    if (!fileUrlField) return [];
    var urls = [];
    String(fileUrlField).split(/\r?\n+/).forEach(function (line) {
      var trimmed = line.trim();
      if (!trimmed) return;
      // รักษา data: URL ที่มีเครื่องหมายจุลภาค (, ) ไว้ทั้งเส้น
      if (trimmed.indexOf('data:') === 0) {
        urls.push(trimmed);
        return;
      }
      // แยกกรณีมีหลายลิงก์คั่นด้วยช่องว่าง จุลภาค หรือติดกัน (...https://...)
      var normalized = trimmed.replace(/(?!^)(https?:\/\/)/gi, '\n$1');
      normalized.split(/[\s,]+/).forEach(function (part) {
        var clean = part.trim();
        if (clean) urls.push(clean);
      });
    });
    return urls;
  }

  function showToast(message, type) {
    var container = document.getElementById('toastContainer');
    if (!container) return;
    var el = document.createElement('div');
    el.className = 'toast ' + (type || 'info');
    el.textContent = message;
    container.appendChild(el);
    setTimeout(function () {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 250);
    }, 3400);
  }

  // =========================================================================
  // 2. Session & Mode Management
  // =========================================================================

  function getGasUrl() {
    return (localStorage.getItem(STORAGE_KEYS.GAS_URL) || DEFAULT_GAS_URL || '').trim();
  }

  function setGasUrl(url) {
    var clean = String(url || '').trim();
    if (clean) {
      localStorage.setItem(STORAGE_KEYS.GAS_URL, clean);
    } else {
      localStorage.removeItem(STORAGE_KEYS.GAS_URL);
    }
  }

  function isLiveMode() {
    return getGasUrl() !== '';
  }

  // ระบบนี้ไม่มีการล็อกอิน: ทุกคนที่เปิดหน้าเว็บใช้งานได้ทันที
  var OPEN_USER = {
    id: 'USR-OPEN',
    username: 'staff',
    fullName: 'เจ้าหน้าที่สารบรรณ',
    role: 'ADMIN'
  };

  function getCurrentUser() {
    return OPEN_USER;
  }

  // =========================================================================
  // 3. Built-in Local Demo Engine (ใช้งานได้ทันทีก่อนเชื่อม Google Apps Script)
  // =========================================================================

  function getSeedDemoDb() {
    var nowYear = new Date().getFullYear();
    var yearBE = String(nowYear + 543);
    var mNow = ('0' + (new Date().getMonth() + 1)).slice(-2);
    var mPrev = ('0' + Math.max(1, new Date().getMonth())).slice(-2);

    return {
      settings: {
        ORG_NAME: 'สำนักงานทะเบียนหนังสือราชการ',
        CURRENT_YEAR_BE: yearBE,
        RECEIVE_PREFIX: '',
        RECEIVE_NEXT_NO: '4',
        RECEIVE_PADDING: '3',
        SEND_PREFIX: 'ส-',
        SEND_NEXT_NO: '4',
        SEND_PADDING: '3',
        DRIVE_FOLDER_ID: 'DEMO-LOCAL-STORAGE',
        DRIVE_PUBLIC_VIEW: 'ANYONE_WITH_LINK'
      },
      receive: [
        {
          ID: 'RCV-DEMO-001',
          REGISTER_NO: '001/' + yearBE,
          BOOK_FROM: 'สำนักงานปลัดกระทรวง',
          SUBJECT: 'ขอความร่วมมือสำรวจข้อมูลครุภัณฑ์ประจำปีงบประมาณ',
          BOOK_TO: 'หัวหน้าสำนักงาน',
          BOOK_DATE: nowYear + '-' + mPrev + '-12',
          RECEIVE_DATE: nowYear + '-' + mPrev + '-14',
          FILE_URL: '',
          STATUS: 'เสร็จสิ้น',
          REMARK: 'ส่งต่อฝ่ายพัสดุดำเนินการเรียบร้อย',
          CREATED_AT: nowYear + '-' + mPrev + '-14T10:15:00+07:00',
          UPDATED_AT: nowYear + '-' + mPrev + '-16T14:20:00+07:00'
        },
        {
          ID: 'RCV-DEMO-002',
          REGISTER_NO: '002/' + yearBE,
          BOOK_FROM: 'กรมบัญชีกลาง',
          SUBJECT: 'แจ้งเวียนหลักเกณฑ์การเบิกจ่ายค่าใช้จ่ายในการฝึกอบรม',
          BOOK_TO: 'กลุ่มงานการเงินและบัญชี',
          BOOK_DATE: nowYear + '-' + mNow + '-01',
          RECEIVE_DATE: nowYear + '-' + mNow + '-01',
          FILE_URL: '',
          STATUS: 'กำลังดำเนินการ',
          REMARK: 'เวียนแจ้งเจ้าหน้าที่ที่เกี่ยวข้องทราบ',
          CREATED_AT: nowYear + '-' + mNow + '-01T09:30:00+07:00',
          UPDATED_AT: nowYear + '-' + mNow + '-01T09:30:00+07:00'
        },
        {
          ID: 'RCV-DEMO-003',
          REGISTER_NO: '003/' + yearBE,
          BOOK_FROM: 'สำนักงานจังหวัด',
          SUBJECT: 'ขอเชิญเข้าร่วมประชุมหารือแนวทางพัฒนาระบบสารบรรณอิเล็กทรอนิกส์',
          BOOK_TO: 'ผู้อำนวยการกองกลาง',
          BOOK_DATE: nowYear + '-' + mNow + '-02',
          RECEIVE_DATE: todayIso(),
          FILE_URL: '',
          STATUS: 'รอดำเนินการ',
          REMARK: 'ประชุมวันที่ 15 เวลา 09.30 น.',
          CREATED_AT: todayIso() + 'T11:00:00+07:00',
          UPDATED_AT: todayIso() + 'T11:00:00+07:00'
        }
      ],
      send: [
        {
          ID: 'SND-DEMO-001',
          REGISTER_NO: 'ส-001/' + yearBE,
          BOOK_FROM: 'ฝ่ายบริหารทั่วไป',
          SUBJECT: 'นำส่งรายงานผลการดำเนินงานประจำไตรมาสที่ 1',
          BOOK_TO: 'สำนักงานปลัดกระทรวง',
          BOOK_DATE: nowYear + '-' + mPrev + '-20',
          SEND_DATE: nowYear + '-' + mPrev + '-21',
          FILE_URL: '',
          STATUS: 'จัดเก็บแล้ว',
          REMARK: 'จัดส่งทางไปรษณีย์ลงทะเบียนและระบบอิเล็กทรอนิกส์',
          CREATED_AT: nowYear + '-' + mPrev + '-21T13:45:00+07:00',
          UPDATED_AT: nowYear + '-' + mPrev + '-21T13:45:00+07:00'
        },
        {
          ID: 'SND-DEMO-002',
          REGISTER_NO: 'ส-002/' + yearBE,
          BOOK_FROM: 'กลุ่มงานบุคคล',
          SUBJECT: 'ขออนุมัติส่งบุคลากรเข้ารับการอบรมเชิงปฏิบัติการ',
          BOOK_TO: 'สถาบันพัฒนาบุคลากรภาครัฐ',
          BOOK_DATE: nowYear + '-' + mNow + '-01',
          SEND_DATE: nowYear + '-' + mNow + '-02',
          FILE_URL: '',
          STATUS: 'เสร็จสิ้น',
          REMARK: '',
          CREATED_AT: nowYear + '-' + mNow + '-02T10:10:00+07:00',
          UPDATED_AT: nowYear + '-' + mNow + '-02T10:10:00+07:00'
        },
        {
          ID: 'SND-DEMO-003',
          REGISTER_NO: 'ส-003/' + yearBE,
          BOOK_FROM: 'ฝ่ายพัสดุ',
          SUBJECT: 'ขอความอนุเคราะห์ตรวจสอบคุณลักษณะเฉพาะครุภัณฑ์สำนักงาน',
          BOOK_TO: 'ศูนย์เทคโนโลยีสารสนเทศ',
          BOOK_DATE: todayIso(),
          SEND_DATE: todayIso(),
          FILE_URL: '',
          STATUS: 'รอดำเนินการ',
          REMARK: 'แนบเอกสาร TOR จำนวน 1 ชุด',
          CREATED_AT: todayIso() + 'T14:00:00+07:00',
          UPDATED_AT: todayIso() + 'T14:00:00+07:00'
        }
      ],
      logs: [
        {
          ID: 'LOG-001',
          TIMESTAMP: todayIso() + 'T08:30:00+07:00',
          USER_ID: 'USR-001',
          USERNAME: 'admin',
          ACTION: 'SYSTEM_INIT',
          TARGET_TYPE: 'DEMO',
          TARGET_ID: 'INIT',
          DETAIL: 'เริ่มต้นฐานข้อมูลตัวอย่าง (Demo Mode)'
        }
      ]
    };
  }

  function loadDemoDb() {
    try {
      var raw = localStorage.getItem(STORAGE_KEYS.DEMO_DB);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    var seeded = getSeedDemoDb();
    saveDemoDb(seeded);
    return seeded;
  }

  function saveDemoDb(db) {
    localStorage.setItem(STORAGE_KEYS.DEMO_DB, JSON.stringify(db));
  }

  function demoFormatRegNo(prefix, seq, padding, yearBE) {
    var pad = parseInt(padding, 10) || 3;
    var s = String(seq || 1);
    while (s.length < pad) s = '0' + s;
    return (prefix || '') + s + '/' + yearBE;
  }

  function demoExtractYearMonth(dateStr) {
    if (!dateStr) return { year: '', month: '' };
    var m = String(dateStr).match(/^(\d{4})-(\d{2})/);
    if (!m) return { year: '', month: '' };
    var y = parseInt(m[1], 10);
    return { year: String(y < 2400 ? y + 543 : y), month: String(parseInt(m[2], 10)) };
  }

  function demoFilterRows(rows, dateField, f) {
    f = f || {};
    var regNo = (f.registerNo || '').toLowerCase().trim();
    var subject = (f.subject || '').toLowerCase().trim();
    var bookFrom = (f.bookFrom || '').toLowerCase().trim();
    var bookTo = (f.bookTo || '').toLowerCase().trim();
    var keyword = (f.keyword || '').toLowerCase().trim();
    var status = (f.status || '').trim();
    var dateFrom = (f.dateFrom || '').trim();
    var dateTo = (f.dateTo || '').trim();

    return rows.filter(function (r) {
      if (regNo && String(r.REGISTER_NO || '').toLowerCase().indexOf(regNo) === -1) return false;
      if (subject && String(r.SUBJECT || '').toLowerCase().indexOf(subject) === -1) return false;
      if (bookFrom && String(r.BOOK_FROM || '').toLowerCase().indexOf(bookFrom) === -1) return false;
      if (bookTo && String(r.BOOK_TO || '').toLowerCase().indexOf(bookTo) === -1) return false;
      if (status && r.STATUS !== status) return false;
      if (keyword) {
        var hay = [r.REGISTER_NO, r.SUBJECT, r.BOOK_FROM, r.BOOK_TO, r.REMARK, r.STATUS].join(' ').toLowerCase();
        if (hay.indexOf(keyword) === -1) return false;
      }
      var d = String(r[dateField] || r.BOOK_DATE || '');
      if (dateFrom && (!d || d < dateFrom)) return false;
      if (dateTo && (!d || d > dateTo)) return false;
      return true;
    }).sort(function (a, b) {
      return String(b.CREATED_AT || '').localeCompare(String(a.CREATED_AT || ''));
    });
  }

  function demoRequireRole() {
    return OPEN_USER;
  }


  function demoWriteLog(db, user, action, targetType, targetId, detail) {
    db.logs.unshift({
      ID: 'LOG-' + Date.now(),
      TIMESTAMP: new Date().toISOString(),
      USER_ID: user ? user.id : 'SYSTEM',
      USERNAME: user ? user.username : 'SYSTEM',
      ACTION: action,
      TARGET_TYPE: targetType,
      TARGET_ID: targetId,
      DETAIL: detail
    });
    if (db.logs.length > 200) db.logs.length = 200;
  }

  function demoApiHandler(action, payload) {
    var db = loadDemoDb();
    payload = payload || {};
    var actor;

    switch (action) {
      case 'ping':
        return { status: 'DEMO_ONLINE' };

      case 'getPublicSettings':
        return Object.assign({}, db.settings);

      case 'getDashboard': {
        var targetYear = String(payload.yearBE || db.settings.CURRENT_YEAR_BE);
        var mRec = new Array(12).fill(0);
        var mSnd = new Array(12).fill(0);
        var yRec = 0, ySnd = 0;

        db.receive.forEach(function (r) {
          var ym = demoExtractYearMonth(r.RECEIVE_DATE || r.BOOK_DATE);
          if (ym.year === targetYear) {
            yRec++;
            var idx = parseInt(ym.month, 10) - 1;
            if (idx >= 0 && idx < 12) mRec[idx]++;
          }
        });
        db.send.forEach(function (r) {
          var ym = demoExtractYearMonth(r.SEND_DATE || r.BOOK_DATE);
          if (ym.year === targetYear) {
            ySnd++;
            var idx = parseInt(ym.month, 10) - 1;
            if (idx >= 0 && idx < 12) mSnd[idx]++;
          }
        });

        var combined = db.receive.map(function (r) {
          return Object.assign({}, r, { DOC_TYPE: 'RECEIVE', ACTION_DATE: r.RECEIVE_DATE });
        }).concat(db.send.map(function (r) {
          return Object.assign({}, r, { DOC_TYPE: 'SEND', ACTION_DATE: r.SEND_DATE });
        })).sort(function (a, b) {
          return String(b.CREATED_AT || '').localeCompare(String(a.CREATED_AT || ''));
        });

        return {
          orgName: db.settings.ORG_NAME,
          currentYearBE: targetYear,
          totalReceive: db.receive.length,
          totalSend: db.send.length,
          yearlyReceive: yRec,
          yearlySend: ySnd,
          yearlyTotal: yRec + ySnd,
          nextReceiveNo: demoFormatRegNo(db.settings.RECEIVE_PREFIX, db.settings.RECEIVE_NEXT_NO, db.settings.RECEIVE_PADDING, db.settings.CURRENT_YEAR_BE),
          nextSendNo: demoFormatRegNo(db.settings.SEND_PREFIX, db.settings.SEND_NEXT_NO, db.settings.SEND_PADDING, db.settings.CURRENT_YEAR_BE),
          monthlyReceive: mRec,
          monthlySend: mSnd,
          recentDocuments: combined.slice(0, 10)
        };
      }

      case 'getReceiveList':
        return {
          items: demoFilterRows(db.receive, 'RECEIVE_DATE', payload),
          nextRegisterNo: demoFormatRegNo(db.settings.RECEIVE_PREFIX, db.settings.RECEIVE_NEXT_NO, db.settings.RECEIVE_PADDING, db.settings.CURRENT_YEAR_BE)
        };

      case 'getSendList':
        return {
          items: demoFilterRows(db.send, 'SEND_DATE', payload),
          nextRegisterNo: demoFormatRegNo(db.settings.SEND_PREFIX, db.settings.SEND_NEXT_NO, db.settings.SEND_PADDING, db.settings.CURRENT_YEAR_BE)
        };

      case 'createReceive':
      case 'createSend': {
        actor = demoRequireRole(['ADMIN', 'STAFF']);
        var isSend = action === 'createSend';
        var list = isSend ? db.send : db.receive;
        var dateField = isSend ? 'SEND_DATE' : 'RECEIVE_DATE';
        var seqKey = isSend ? 'SEND_NEXT_NO' : 'RECEIVE_NEXT_NO';
        var prefixKey = isSend ? 'SEND_PREFIX' : 'RECEIVE_PREFIX';
        var padKey = isSend ? 'SEND_PADDING' : 'RECEIVE_PADDING';

        var regNo = payload.REGISTER_NO ? String(payload.REGISTER_NO).trim() : '';
        if (!regNo) {
          var seq = parseInt(db.settings[seqKey], 10) || 1;
          regNo = demoFormatRegNo(db.settings[prefixKey], seq, db.settings[padKey], db.settings.CURRENT_YEAR_BE);
          db.settings[seqKey] = String(seq + 1);
        }

        var fileUrls = parseFileUrls(payload.FILE_URL);
        if (payload.files && payload.files.length > 0) {
          payload.files.forEach(function (f) {
            if (f.dataUrl) fileUrls.push(f.dataUrl);
          });
        }

        var now = new Date().toISOString();
        var rec = {
          ID: (isSend ? 'SND-' : 'RCV-') + Date.now(),
          REGISTER_NO: regNo,
          BOOK_FROM: String(payload.BOOK_FROM || '').trim(),
          SUBJECT: String(payload.SUBJECT || '').trim(),
          BOOK_TO: String(payload.BOOK_TO || '').trim(),
          BOOK_DATE: payload.BOOK_DATE || todayIso(),
          FILE_URL: fileUrls.join('\n'),
          STATUS: payload.STATUS || 'รอดำเนินการ',
          REMARK: payload.REMARK || '',
          CREATED_AT: now,
          UPDATED_AT: now
        };
        rec[dateField] = payload[dateField] || todayIso();

        list.unshift(rec);
        demoWriteLog(db, actor, isSend ? 'CREATE_SEND' : 'CREATE_RECEIVE', isSend ? 'SEND' : 'RECEIVE', rec.ID, 'เพิ่มหนังสือเลขทะเบียน ' + regNo);
        try {
          saveDemoDb(db);
        } catch (quotaErr) {
          throw new Error('ไฟล์แนบมีขนาดใหญ่เกินพื้นที่ Demo LocalStorage (กรุณาลดขนาดไฟล์หรือเชื่อมต่อ Google Drive จริง)');
        }
        return rec;
      }

      case 'updateReceive':
      case 'updateSend': {
        actor = demoRequireRole(['ADMIN', 'STAFF']);
        var isSendUpd = action === 'updateSend';
        var targetList = isSendUpd ? db.send : db.receive;
        var dfUpd = isSendUpd ? 'SEND_DATE' : 'RECEIVE_DATE';
        var idx = targetList.findIndex(function (r) { return r.ID === payload.ID; });
        if (idx === -1) throw new Error('ไม่พบรายการที่ต้องการแก้ไข');

        var existing = targetList[idx];
        var updUrls = parseFileUrls(payload.FILE_URL !== undefined ? payload.FILE_URL : existing.FILE_URL);
        if (payload.files && payload.files.length > 0) {
          payload.files.forEach(function (f) {
            if (f.dataUrl) updUrls.push(f.dataUrl);
          });
        }

        var updated = Object.assign({}, existing, {
          REGISTER_NO: payload.REGISTER_NO !== undefined ? payload.REGISTER_NO : existing.REGISTER_NO,
          BOOK_FROM: payload.BOOK_FROM !== undefined ? payload.BOOK_FROM : existing.BOOK_FROM,
          SUBJECT: payload.SUBJECT !== undefined ? payload.SUBJECT : existing.SUBJECT,
          BOOK_TO: payload.BOOK_TO !== undefined ? payload.BOOK_TO : existing.BOOK_TO,
          BOOK_DATE: payload.BOOK_DATE !== undefined ? payload.BOOK_DATE : existing.BOOK_DATE,
          FILE_URL: updUrls.join('\n'),
          STATUS: payload.STATUS !== undefined ? payload.STATUS : existing.STATUS,
          REMARK: payload.REMARK !== undefined ? payload.REMARK : existing.REMARK,
          UPDATED_AT: new Date().toISOString()
        });
        updated[dfUpd] = payload[dfUpd] !== undefined ? payload[dfUpd] : existing[dfUpd];

        targetList[idx] = updated;
        demoWriteLog(db, actor, isSendUpd ? 'UPDATE_SEND' : 'UPDATE_RECEIVE', isSendUpd ? 'SEND' : 'RECEIVE', updated.ID, 'แก้ไขหนังสือ ' + updated.REGISTER_NO);
        saveDemoDb(db);
        return updated;
      }

      case 'deleteReceive':
      case 'deleteSend': {
        actor = demoRequireRole(['ADMIN']);
        var isSendDel = action === 'deleteSend';
        var delList = isSendDel ? db.send : db.receive;
        var delIdx = delList.findIndex(function (r) { return r.ID === payload.id; });
        if (delIdx === -1) throw new Error('ไม่พบรายการที่ต้องการลบ');
        var removed = delList.splice(delIdx, 1)[0];
        demoWriteLog(db, actor, isSendDel ? 'DELETE_SEND' : 'DELETE_RECEIVE', isSendDel ? 'SEND' : 'RECEIVE', payload.id, 'ลบหนังสือ ' + removed.REGISTER_NO);
        saveDemoDb(db);
        return { deleted: true, id: payload.id };
      }

      case 'searchDocuments': {
        var dt = String(payload.docType || 'ALL').toUpperCase();
        var items = [];
        if (dt === 'ALL' || dt === 'RECEIVE') {
          demoFilterRows(db.receive, 'RECEIVE_DATE', payload).forEach(function (r) {
            items.push(Object.assign({}, r, { DOC_TYPE: 'RECEIVE', ACTION_DATE: r.RECEIVE_DATE }));
          });
        }
        if (dt === 'ALL' || dt === 'SEND') {
          demoFilterRows(db.send, 'SEND_DATE', payload).forEach(function (r) {
            items.push(Object.assign({}, r, { DOC_TYPE: 'SEND', ACTION_DATE: r.SEND_DATE }));
          });
        }
        return items.sort(function (a, b) {
          return String(b.CREATED_AT || '').localeCompare(String(a.CREATED_AT || ''));
        });
      }

      case 'getMonthlyReport': {
        var rType = String(payload.docType || 'RECEIVE').toUpperCase() === 'SEND' ? 'SEND' : 'RECEIVE';
        var rDateField = rType === 'SEND' ? 'SEND_DATE' : 'RECEIVE_DATE';
        var rRows = rType === 'SEND' ? db.send : db.receive;
        var rMonth = String(parseInt(payload.month, 10) || (new Date().getMonth() + 1));
        var rYear = String(payload.yearBE || db.settings.CURRENT_YEAR_BE);

        var rItems = rRows.filter(function (r) {
          var ym = demoExtractYearMonth(r[rDateField] || r.BOOK_DATE);
          return ym.year === rYear && ym.month === rMonth;
        }).sort(function (a, b) {
          return String(a[rDateField] || '').localeCompare(String(b[rDateField] || ''));
        });

        return {
          reportType: rType === 'SEND' ? 'MONTHLY_SEND' : 'MONTHLY_RECEIVE',
          docType: rType,
          month: parseInt(rMonth, 10),
          yearBE: rYear,
          orgName: db.settings.ORG_NAME,
          total: rItems.length,
          items: rItems
        };
      }

      case 'getAnnualReport': {
        var aYear = String(payload.yearBE || db.settings.CURRENT_YEAR_BE);
        var aType = String(payload.docType || 'ALL').toUpperCase();
        var breakdown = [];
        for (var m = 1; m <= 12; m++) {
          breakdown.push({ month: m, receiveCount: 0, sendCount: 0, total: 0 });
        }
        var aItems = [];
        if (aType !== 'SEND') {
          db.receive.forEach(function (r) {
            var ym = demoExtractYearMonth(r.RECEIVE_DATE || r.BOOK_DATE);
            if (ym.year === aYear) {
              var idx = parseInt(ym.month, 10) - 1;
              if (idx >= 0 && idx < 12) { breakdown[idx].receiveCount++; breakdown[idx].total++; }
              aItems.push(Object.assign({}, r, { DOC_TYPE: 'RECEIVE', ACTION_DATE: r.RECEIVE_DATE }));
            }
          });
        }
        if (aType !== 'RECEIVE') {
          db.send.forEach(function (r) {
            var ym = demoExtractYearMonth(r.SEND_DATE || r.BOOK_DATE);
            if (ym.year === aYear) {
              var idx = parseInt(ym.month, 10) - 1;
              if (idx >= 0 && idx < 12) { breakdown[idx].sendCount++; breakdown[idx].total++; }
              aItems.push(Object.assign({}, r, { DOC_TYPE: 'SEND', ACTION_DATE: r.SEND_DATE }));
            }
          });
        }
        aItems.sort(function (a, b) {
          return String(a.ACTION_DATE || '').localeCompare(String(b.ACTION_DATE || ''));
        });
        var totR = breakdown.reduce(function (acc, c) { return acc + c.receiveCount; }, 0);
        var totS = breakdown.reduce(function (acc, c) { return acc + c.sendCount; }, 0);
        return {
          reportType: 'ANNUAL',
          yearBE: aYear,
          docType: aType,
          orgName: db.settings.ORG_NAME,
          totalReceive: totR,
          totalSend: totS,
          totalAll: totR + totS,
          monthlyBreakdown: breakdown,
          items: aItems
        };
      }

      case 'getSettings':
        demoRequireRole(['ADMIN']);
        return { map: db.settings, items: [] };

      case 'updateSettings':
        actor = demoRequireRole(['ADMIN']);
        Object.keys(payload).forEach(function (k) {
          if (db.settings.hasOwnProperty(k)) db.settings[k] = String(payload[k]);
        });
        demoWriteLog(db, actor, 'UPDATE_SETTINGS', 'SETTINGS', 'CONFIG', 'อัปเดตการตั้งค่าระบบ (Demo Mode)');
        saveDemoDb(db);
        return db.settings;

      case 'getLogs':
        demoRequireRole(['ADMIN']);
        return db.logs.slice(0, 100);

      default:
        throw new Error('ไม่รู้จัก action: ' + action);
    }
  }

  // =========================================================================
  // 4. Unified API Request Wrapper (Live GAS or Demo Mode)
  // =========================================================================

  async function callApi(action, payload) {
    var gasUrl = getGasUrl();

    if (!gasUrl) {
      return demoApiHandler(action, payload);
    }

    // งานอ่านข้อมูล (ไม่แก้ข้อมูล) ลองซ้ำอัตโนมัติได้อย่างปลอดภัย ส่วนงานบันทึก/ลบ ไม่ลองซ้ำเพื่อกันข้อมูลซ้ำ
    var isRead = /^(ping|get|search|list)/.test(action);
    var maxTries = isRead ? 3 : 1;
    var response = null;
    var lastErr = null;

    for (var attempt = 1; attempt <= maxTries; attempt++) {
      try {
        response = await fetch(gasUrl, {
          method: 'POST',
          // ใช้ text/plain เพื่อหลีกเลี่ยง CORS Preflight (OPTIONS) บน Google Apps Script Web App
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: action,
            payload: payload || {}
          })
        });
        break;
      } catch (netErr) {
        lastErr = netErr;
        if (attempt < maxTries) {
          await new Promise(function (r) { setTimeout(r, 700 * attempt); });
        }
      }
    }

    if (!response) {
      if (isRead) {
        throw new Error('เชื่อมต่อ Google Apps Script ไม่สำเร็จ (' + (lastErr ? lastErr.message : '') + ') กรุณาลองใหม่อีกครั้ง');
      }
      var noResp = new Error('ไม่ได้รับการตอบกลับจากเซิร์ฟเวอร์');
      noResp.code = 'NO_RESPONSE';
      throw noResp;
    }

    var json;
    try {
      json = await response.json();
    } catch (parseErr) {
      throw new Error('เซิร์ฟเวอร์ตอบกลับไม่ใช่ JSON (ตรวจสอบสิทธิ์ Deploy Web App: Anyone)');
    }

    if (!json.success) {
      var err = new Error(json.message || 'เกิดข้อผิดพลาดจากเซิร์ฟเวอร์');
      err.code = json.errorCode;
      throw err;
    }

    return json.data;
  }

  // =========================================================================
  // 5. Shared UI Shell (Topbar, Sidebar, Modals)
  // =========================================================================

  var NAV_ITEMS = [
    {
      id: 'dashboard',
      label: 'ภาพรวมระบบ',
      href: 'index.html',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>'
    },
    {
      id: 'receive',
      label: 'ทะเบียนหนังสือรับ',
      href: 'receive.html',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>'
    },
    {
      id: 'send',
      label: 'ทะเบียนหนังสือส่ง',
      href: 'send.html',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>'
    },
    {
      id: 'search',
      label: 'ค้นหาหนังสือ',
      href: 'search.html',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>'
    },
    {
      id: 'report',
      label: 'รายงาน',
      href: 'report.html',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>'
    },
    {
      id: 'settings',
      label: 'ตั้งค่าระบบ',
      href: 'settings.html',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>'
    }
  ];

  function renderSharedModals() {
    if (document.getElementById('toastContainer')) return;

    var wrapper = document.createElement('div');
    wrapper.innerHTML = [
      '<div id="toastContainer" class="toast-container"></div>',

      // File Preview Modal
      '<div id="filePreviewModal" class="modal-backdrop">',
      '  <div class="modal modal-lg">',
      '    <div class="modal-header">',
      '      <h3 id="filePreviewTitle">เปิดดูเอกสารแนบ</h3>',
      '      <button type="button" class="modal-close" data-close-modal="filePreviewModal">&times;</button>',
      '    </div>',
      '    <div class="modal-body">',
      '      <div id="filePreviewTabs" class="preview-tabs"></div>',
      '      <div id="filePreviewBox" class="preview-box"></div>',
      '      <div id="filePreviewActions" style="margin-top:12px; display:flex; justify-content:flex-end; gap:10px;"></div>',
      '    </div>',
      '  </div>',
      '</div>',

      // Document Add/Edit Modal
      '<div id="docFormModal" class="modal-backdrop">',
      '  <div class="modal">',
      '    <div class="modal-header">',
      '      <h3 id="docModalTitle">เพิ่มหนังสือ</h3>',
      '      <button type="button" class="modal-close" data-close-modal="docFormModal">&times;</button>',
      '    </div>',
      '    <form id="docForm">',
      '      <div class="modal-body">',
      '        <input type="hidden" id="docId">',
      '        <div class="form-grid">',
      '          <div class="form-group">',
      '            <label class="form-label" id="docRegNoLabel">เลขทะเบียน</label>',
      '            <input type="text" id="docRegNo" class="form-control" placeholder="ระบบกำหนดให้อัตโนมัติ">',
      '            <span class="form-hint" id="docRegNoHint">เว้นว่างเพื่อรันเลขทะเบียนอัตโนมัติ</span>',
      '          </div>',
      '          <div class="form-group">',
      '            <label class="form-label">สถานะ</label>',
      '            <select id="docStatus" class="form-control">',
      STATUS_OPTIONS.map(function (s) { return '<option value="' + s + '">' + s + '</option>'; }).join(''),
      '            </select>',
      '          </div>',
      '          <div class="form-group full-width">',
      '            <label class="form-label">หนังสือจาก <span class="req">*</span></label>',
      '            <input type="text" id="docFrom" class="form-control" required placeholder="ระบุหน่วยงานต้นทาง">',
      '          </div>',
      '          <div class="form-group full-width">',
      '            <label class="form-label">ชื่อเรื่อง <span class="req">*</span></label>',
      '            <input type="text" id="docSubject" class="form-control" required placeholder="ระบุชื่อเรื่องหนังสือ">',
      '          </div>',
      '          <div class="form-group full-width">',
      '            <label class="form-label">หนังสือถึง <span class="req">*</span></label>',
      '            <input type="text" id="docTo" class="form-control" required placeholder="ระบุผู้รับหรือหน่วยงานปลายทาง">',
      '          </div>',
      '          <div class="form-group">',
      '            <label class="form-label" id="docBookDateLabel">วันที่บนหนังสือ</label>',
      '            <input type="date" id="docBookDate" class="form-control">',
      '          </div>',
      '          <div class="form-group">',
      '            <label class="form-label" id="docActionDateLabel">วันที่รับหนังสือ</label>',
      '            <input type="date" id="docActionDate" class="form-control">',
      '          </div>',
      '          <div class="form-group full-width">',
      '            <label class="form-label">แนบภาพหรือไฟล์หนังสือ (Google Drive)</label>',
      '            <div id="docDropzone" class="dropzone">',
      '              <div class="dropzone-icon"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg></div>',
      '              <p>คลิกหรือลากไฟล์มาวางเพื่อเพิ่มรูปภาพหรือ PDF</p>',
      '              <span>รองรับหลายไฟล์ (JPG, PNG, WEBP, PDF) ย่อภาพอัตโนมัติ และกด Ctrl+V เพื่อวางภาพจากคลิปบอร์ดได้</span>',
      '              <input type="file" id="docFileInput" accept="image/*,application/pdf" multiple style="display:none;">',
      '            </div>',
      '            <div style="display:flex;gap:8px;margin-top:8px;">',
      '              <input type="url" id="docDriveLinkInput" class="form-control" placeholder="หรือวางลิงก์ไฟล์ Google Drive ที่มีอยู่ (https://drive.google.com/...)">',
      '              <button type="button" class="btn btn-secondary" id="addDriveLinkBtn">เพิ่มลิงก์</button>',
      '            </div>',
      '            <div id="docAttachmentList" class="attachment-list"></div>',
      '          </div>',
      '          <div class="form-group full-width">',
      '            <label class="form-label">หมายเหตุ</label>',
      '            <textarea id="docRemark" class="form-control" rows="2" placeholder="รายละเอียดเพิ่มเติม (ไม่บังคับ)"></textarea>',
      '          </div>',
      '        </div>',
      '      </div>',
      '      <div class="modal-footer">',
      '        <button type="button" class="btn btn-secondary" data-close-modal="docFormModal">ยกเลิก</button>',
      '        <button type="submit" class="btn btn-success" id="docSubmitBtn">บันทึกข้อมูล</button>',
      '      </div>',
      '    </form>',
      '  </div>',
      '</div>'
    ].join('\n');

    document.body.appendChild(wrapper);

    // Close modal listeners
    document.querySelectorAll('[data-close-modal]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        closeModal(btn.getAttribute('data-close-modal'));
      });
    });

    document.querySelectorAll('.modal-backdrop').forEach(function (bd) {
      bd.addEventListener('click', function (e) {
        if (e.target === bd) bd.classList.remove('open');
      });
    });


    setupDropzoneHandlers();
  }

  function openModal(id) {
    var el = document.getElementById(id);
    if (el) el.classList.add('open');
  }

  function closeModal(id) {
    var el = document.getElementById(id);
    if (el) el.classList.remove('open');
  }

  function renderAuthHeader() {
    var modePill = document.getElementById('topbarModePill');
    if (!modePill) return;
    if (isLiveMode()) {
      modePill.className = 'mode-pill is-live';
      modePill.innerHTML = '<span class="mode-dot"></span> Google Sheets Live';
    } else {
      modePill.className = 'mode-pill';
      modePill.innerHTML = '<span class="mode-dot"></span> Demo Mode (Local)';
    }
  }

  async function initShell(activeNavId) {
    renderSharedModals();

    var topbar = document.getElementById('appTopbar');
    if (topbar) {
      topbar.className = 'topbar';
      topbar.innerHTML = [
        '<div class="topbar-left">',
        '  <button type="button" class="menu-toggle" id="sidebarToggleBtn" aria-label="เปิดเมนู">&#9776;</button>',
        '  <div class="brand-emblem">',
        '    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/></svg>',
        '  </div>',
        '  <div class="brand-title">',
        '    <h1>ระบบทะเบียนหนังสือรับ-ส่ง</h1>',
        '    <span>DOCUMENT REGISTRATION SYSTEM</span>',
        '  </div>',
        '</div>',
        '<div class="topbar-right">',
        '  <div id="topbarModePill" class="mode-pill"></div>',
        '</div>'
      ].join('');
    }

    var sidebar = document.getElementById('appSidebar');
    if (sidebar) {
      sidebar.className = 'sidebar';
      var navHtml = NAV_ITEMS.map(function (item) {
        var activeCls = item.id === activeNavId ? ' active' : '';
        return '<li><a class="nav-link' + activeCls + '" href="' + item.href + '">' + item.icon + '<span>' + item.label + '</span></a></li>';
      }).join('');

      sidebar.innerHTML = [
        '<div>',
        '  <div class="sidebar-section-label">เมนูจัดการ</div>',
        '  <ul class="nav-list">' + navHtml + '</ul>',
        '</div>',
        '<div class="sidebar-footer">',
        '  <div class="sidebar-org-box">',
        '    <strong id="sidebarOrgName">สำนักงานทะเบียนหนังสือราชการ</strong>',
        '    <span id="sidebarYearInfo">ปี พ.ศ. ' + (new Date().getFullYear() + 543) + '</span>',
        '  </div>',
        '</div>'
      ].join('');
    }

    var toggleBtn = document.getElementById('sidebarToggleBtn');
    if (toggleBtn && sidebar) {
      toggleBtn.addEventListener('click', function () {
        sidebar.classList.toggle('open');
      });
    }

    renderAuthHeader();

    // โหลดชื่อหน่วยงานและปี พ.ศ. ปัจจุบัน
    try {
      var pubSettings = await callApi('getPublicSettings', {});
      if (pubSettings) {
        var orgEl = document.getElementById('sidebarOrgName');
        var yearEl = document.getElementById('sidebarYearInfo');
        if (orgEl && pubSettings.ORG_NAME) orgEl.textContent = pubSettings.ORG_NAME;
        if (yearEl && pubSettings.CURRENT_YEAR_BE) yearEl.textContent = 'ปี พ.ศ. ' + pubSettings.CURRENT_YEAR_BE;
      }
    } catch (e) {}
  }

  // =========================================================================
  // 6. Document Add/Edit Modal & File Upload Handler
  // =========================================================================

  var activeDocConfig = {
    docType: 'RECEIVE',
    onSaved: null
  };

  function setupDropzoneHandlers() {
    var dropzone = document.getElementById('docDropzone');
    var fileInput = document.getElementById('docFileInput');
    if (!dropzone || !fileInput) return;

    dropzone.addEventListener('click', function () {
      fileInput.click();
    });

    dropzone.addEventListener('dragover', function (e) {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });

    dropzone.addEventListener('dragleave', function () {
      dropzone.classList.remove('dragover');
    });

    dropzone.addEventListener('drop', function (e) {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      if (e.dataTransfer && e.dataTransfer.files) {
        handleSelectedFiles(e.dataTransfer.files);
      }
    });

    fileInput.addEventListener('change', function () {
      if (fileInput.files) {
        handleSelectedFiles(fileInput.files);
      }
      fileInput.value = '';
    });

    var addLinkBtn = document.getElementById('addDriveLinkBtn');
    var linkInput = document.getElementById('docDriveLinkInput');
    if (addLinkBtn && linkInput) {
      addLinkBtn.addEventListener('click', function () {
        var raw = linkInput.value.trim();
        if (!raw) return;
        var parsed = parseFileUrls(raw);
        var invalid = parsed.some(function (u) { return !/^https?:\/\//i.test(u); });
        if (parsed.length === 0 || invalid) {
          showToast('กรุณากรอกลิงก์ที่ขึ้นต้นด้วย http:// หรือ https://', 'warning');
          return;
        }
        parsed.forEach(function (u) {
          if (existingAttachments.indexOf(u) === -1) {
            existingAttachments.push(u);
          }
        });
        renderAttachmentList();
        linkInput.value = '';
      });
    }

    document.getElementById('docForm').addEventListener('submit', handleDocFormSubmit);
  }

  // ---------- ตัวช่วยจัดการรูปภาพ ----------
  var MAX_IMAGE_SIDE = 1600;      // ย่อภาพให้ด้านยาวสุดไม่เกินค่านี้ (พิกเซล)
  var IMAGE_QUALITY = 0.85;       // คุณภาพ JPEG หลังย่อภาพ

  function isImageUrl(url) {
    var lower = String(url || '').toLowerCase();
    return lower.indexOf('data:image/') === 0 ||
      /\.(jpg|jpeg|png|gif|webp)(\?|#|$)/i.test(lower) ||
      /#img$/.test(lower);
  }

  // ลิงก์ที่ใช้แสดงเป็น <img> ได้จริง (ไฟล์ใน Google Drive ต้องใช้ลิงก์ thumbnail)
  function getImageSrc(url, size) {
    var driveId = extractDriveFileId(url);
    if (driveId && String(url).indexOf('data:') !== 0) {
      return 'https://drive.google.com/thumbnail?id=' + driveId + '&sz=w' + (size || 1600);
    }
    return String(url).replace(/#img$/, '');
  }

  // ย่อขนาดภาพก่อนอัปโหลด เพื่อให้ส่งเร็วและไม่เกินพื้นที่ Demo LocalStorage
  function compressImageFile(file) {
    return new Promise(function (resolve) {
      var readRaw = function () {
        var r = new FileReader();
        r.onload = function (ev) {
          resolve({ name: file.name, mimeType: file.type || 'application/octet-stream', dataUrl: ev.target.result });
        };
        r.onerror = function () { resolve(null); };
        r.readAsDataURL(file);
      };

      // GIF (อาจเป็นภาพเคลื่อนไหว) และไฟล์ที่ไม่ใช่ภาพ ไม่ย่อ
      if (!/^image\/(jpeg|jpg|png|webp)$/i.test(file.type || '')) {
        readRaw();
        return;
      }

      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight;
        var scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(w, h));
        if (scale === 1 && file.size <= 400 * 1024) {
          URL.revokeObjectURL(url);
          readRaw();
          return;
        }
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        var ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        var dataUrl = canvas.toDataURL('image/jpeg', IMAGE_QUALITY);
        resolve({
          name: String(file.name || 'image').replace(/\.[^.]+$/, '') + '.jpg',
          mimeType: 'image/jpeg',
          dataUrl: dataUrl
        });
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        readRaw();
      };
      img.src = url;
    });
  }

  function handleSelectedFiles(fileList) {
    Array.prototype.forEach.call(fileList, function (file) {
      var okType = /^image\//i.test(file.type || '') || file.type === 'application/pdf' || /\.(pdf|jpe?g|png|gif|webp)$/i.test(file.name || '');
      if (!okType) {
        showToast('ไฟล์ ' + file.name + ' ไม่รองรับ (รองรับเฉพาะรูปภาพและ PDF)', 'warning');
        return;
      }
      if (file.size > 25 * 1024 * 1024) {
        showToast('ไฟล์ ' + file.name + ' มีขนาดใหญ่เกินไป', 'warning');
        return;
      }
      compressImageFile(file).then(function (res) {
        if (!res) {
          showToast('อ่านไฟล์ ' + file.name + ' ไม่สำเร็จ', 'error');
          return;
        }
        // ขนาดจริงหลังย่อ (base64 ≈ 4/3 ของขนาดไบต์)
        var approxBytes = Math.floor((res.dataUrl.length - res.dataUrl.indexOf(',') - 1) * 0.75);
        if (approxBytes > 10 * 1024 * 1024) {
          showToast('ไฟล์ ' + file.name + ' มีขนาดเกิน 10 MB', 'warning');
          return;
        }
        pendingUploads.push({
          name: res.name,
          mimeType: res.mimeType,
          base64: res.dataUrl,
          dataUrl: res.dataUrl
        });
        renderAttachmentList();
      });
    });
  }

  // วางรูปจากคลิปบอร์ด (Ctrl+V) ขณะเปิดฟอร์มเพิ่ม/แก้ไขหนังสือ
  document.addEventListener('paste', function (e) {
    var modal = document.getElementById('docFormModal');
    if (!modal || !modal.classList.contains('open')) return;
    var items = (e.clipboardData && e.clipboardData.items) || [];
    var files = [];
    Array.prototype.forEach.call(items, function (it) {
      if (it.kind === 'file' && /^image\//i.test(it.type)) {
        var f = it.getAsFile();
        if (f) {
          if (!f.name || f.name === 'image.png') {
            try { f = new File([f], 'pasted-' + Date.now() + '.png', { type: f.type }); } catch (err) {}
          }
          files.push(f);
        }
      }
    });
    if (files.length > 0) {
      e.preventDefault();
      handleSelectedFiles(files);
    }
  });

  function attachmentThumb(url, label) {
    if (isImageUrl(url)) {
      return '<img class="attachment-thumb" src="' + escapeHtml(getImageSrc(url, 200)) + '" alt="" loading="lazy">';
    }
    return '<span class="attachment-icon">' + (/\.pdf|application\/pdf/i.test(String(url).slice(0, 40) + String(label || '')) ? '&#128196;' : '&#128206;') + '</span>';
  }

  function renderAttachmentList() {
    var container = document.getElementById('docAttachmentList');
    if (!container) return;

    var html = [];
    existingAttachments.forEach(function (url, idx) {
      var label = url.indexOf('data:') === 0 ? 'ไฟล์ที่บันทึกไว้ #' + (idx + 1) : url;
      html.push(
        '<div class="attachment-item">' +
        '  ' + attachmentThumb(url, label) +
        '  <span class="attachment-name">' + escapeHtml(label) + '</span>' +
        '  <div style="display:flex;gap:6px;">' +
        '    <button type="button" class="btn btn-sm btn-secondary" data-preview-existing="' + idx + '">ดู</button>' +
        '    <button type="button" class="btn btn-sm btn-danger" data-remove-existing="' + idx + '">ลบ</button>' +
        '  </div>' +
        '</div>'
      );
    });

    pendingUploads.forEach(function (f, idx) {
      html.push(
        '<div class="attachment-item" style="background:#f0fdf4;border-color:#bbf7d0;">' +
        '  ' + attachmentThumb(f.dataUrl, f.name) +
        '  <span class="attachment-name"><b>[รออัปโหลด]</b> ' + escapeHtml(f.name) + '</span>' +
        '  <div style="display:flex;gap:6px;">' +
        '    <button type="button" class="btn btn-sm btn-secondary" data-preview-pending="' + idx + '">ดู</button>' +
        '    <button type="button" class="btn btn-sm btn-danger" data-remove-pending="' + idx + '">นำออก</button>' +
        '  </div>' +
        '</div>'
      );
    });

    container.innerHTML = html.join('');

    container.querySelectorAll('[data-preview-pending]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var i = parseInt(btn.getAttribute('data-preview-pending'), 10);
        if (pendingUploads[i]) {
          openFilePreview([pendingUploads[i].dataUrl], 'ตัวอย่าง: ' + pendingUploads[i].name);
        }
      });
    });

    container.querySelectorAll('[data-preview-existing]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var i = parseInt(btn.getAttribute('data-preview-existing'), 10);
        if (existingAttachments[i]) {
          openFilePreview([existingAttachments[i]], 'ตัวอย่างไฟล์แนบ #' + (i + 1));
        }
      });
    });

    container.querySelectorAll('[data-remove-existing]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var i = parseInt(btn.getAttribute('data-remove-existing'), 10);
        existingAttachments.splice(i, 1);
        renderAttachmentList();
      });
    });

    container.querySelectorAll('[data-remove-pending]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var i = parseInt(btn.getAttribute('data-remove-pending'), 10);
        pendingUploads.splice(i, 1);
        renderAttachmentList();
      });
    });
  }

  function openDocModal(options) {
    options = options || {};
    var docType = options.docType === 'SEND' ? 'SEND' : 'RECEIVE';
    var record = options.record || null;
    var isEdit = Boolean(record);

    activeDocConfig.docType = docType;
    activeDocConfig.onSaved = options.onSaved || null;

    pendingUploads = [];
    existingAttachments = record ? parseFileUrls(record.FILE_URL) : [];

    document.getElementById('docModalTitle').textContent = (isEdit ? 'แก้ไข' : 'เพิ่ม') +
      (docType === 'SEND' ? 'หนังสือส่ง' : 'หนังสือรับ');
    document.getElementById('docRegNoLabel').textContent = docType === 'SEND' ? 'เลขทะเบียนส่ง' : 'เลขทะเบียนรับ';
    document.getElementById('docBookDateLabel').textContent = docType === 'SEND' ? 'วันที่ออกหนังสือ' : 'วันที่บนหนังสือ';
    document.getElementById('docActionDateLabel').textContent = docType === 'SEND' ? 'วันที่ส่งหนังสือ' : 'วันที่รับหนังสือ';

    var regHint = document.getElementById('docRegNoHint');
    if (isEdit) {
      regHint.textContent = 'แก้ไขเลขทะเบียนได้ตามต้องการ';
    } else {
      regHint.textContent = 'ระบบกำหนดให้อัตโนมัติ เช่น ' + (options.nextRegisterNo || (docType === 'SEND' ? 'ส-001/2569' : '001/2569')) + ' (เว้นว่างเพื่อรันอัตโนมัติ)';
    }

    document.getElementById('docId').value = record ? record.ID : '';
    document.getElementById('docRegNo').value = record ? (record.REGISTER_NO || '') : '';
    document.getElementById('docStatus').value = record ? (record.STATUS || 'รอดำเนินการ') : 'รอดำเนินการ';
    document.getElementById('docFrom').value = record ? (record.BOOK_FROM || '') : '';
    document.getElementById('docSubject').value = record ? (record.SUBJECT || '') : '';
    document.getElementById('docTo').value = record ? (record.BOOK_TO || '') : '';
    document.getElementById('docBookDate').value = record ? (record.BOOK_DATE || todayIso()) : todayIso();

    var actionDateVal = record
      ? (docType === 'SEND' ? record.SEND_DATE : record.RECEIVE_DATE)
      : todayIso();
    document.getElementById('docActionDate').value = actionDateVal || todayIso();
    document.getElementById('docRemark').value = record ? (record.REMARK || '') : '';

    renderAttachmentList();
    openModal('docFormModal');
  }

  async function handleDocFormSubmit(e) {
    e.preventDefault();
    var btn = document.getElementById('docSubmitBtn');
    btn.disabled = true;
    btn.textContent = 'กำลังบันทึก...';

    try {
      // รวมลิงก์ที่พิมพ์ค้างไว้ในช่องลิงก์ Drive หากผู้ใช้ยังไม่ได้กดปุ่ม "เพิ่มลิงก์"
      var linkInputEl = document.getElementById('docDriveLinkInput');
      if (linkInputEl && linkInputEl.value.trim() !== '') {
        parseFileUrls(linkInputEl.value.trim()).forEach(function (u) {
          if (/^https?:\/\//i.test(u) && existingAttachments.indexOf(u) === -1) {
            existingAttachments.push(u);
          }
        });
        linkInputEl.value = '';
      }

      var id = document.getElementById('docId').value.trim();
      var isEdit = id !== '';
      var isSend = activeDocConfig.docType === 'SEND';
      var dateField = isSend ? 'SEND_DATE' : 'RECEIVE_DATE';

      var payload = {
        REGISTER_NO: document.getElementById('docRegNo').value.trim(),
        STATUS: document.getElementById('docStatus').value,
        BOOK_FROM: document.getElementById('docFrom').value.trim(),
        SUBJECT: document.getElementById('docSubject').value.trim(),
        BOOK_TO: document.getElementById('docTo').value.trim(),
        BOOK_DATE: document.getElementById('docBookDate').value,
        FILE_URL: existingAttachments.join('\n'),
        REMARK: document.getElementById('docRemark').value.trim(),
        files: pendingUploads
      };
      payload[dateField] = document.getElementById('docActionDate').value;
      if (isEdit) payload.ID = id;

      var action = isEdit
        ? (isSend ? 'updateSend' : 'updateReceive')
        : (isSend ? 'createSend' : 'createReceive');

      await callApi(action, payload);
      closeModal('docFormModal');
      showToast(isEdit ? 'แก้ไขข้อมูลหนังสือเรียบร้อยแล้ว' : 'บันทึกทะเบียนหนังสือเรียบร้อยแล้ว', 'success');

      if (typeof activeDocConfig.onSaved === 'function') {
        activeDocConfig.onSaved();
      }
    } catch (err) {
      if (err.code === 'NO_RESPONSE') {
        // คำขอถูกส่งไปแล้วแต่คำตอบไม่กลับมา ข้อมูลอาจถูกบันทึกแล้ว: โหลดรายการใหม่ให้ตรวจสอบ ไม่ให้กดบันทึกซ้ำ
        closeModal('docFormModal');
        showToast('ส่งข้อมูลแล้วแต่ไม่ได้รับคำตอบ กำลังโหลดรายการใหม่ กรุณาตรวจสอบก่อนบันทึกซ้ำ', 'warning');
        if (typeof activeDocConfig.onSaved === 'function') {
          setTimeout(activeDocConfig.onSaved, 1500);
        }
      } else {
        showToast(err.message, 'error');
      }
    } finally {
      btn.disabled = false;
      btn.textContent = 'บันทึกข้อมูล';
    }
  }

  // =========================================================================
  // 7. File Preview Modal (Images, PDFs & Google Drive Links)
  // =========================================================================

  var activePreviewBlobUrl = null;

  function extractDriveFileId(url) {
    var m = String(url).match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    if (m) return m[1];
    var m2 = String(url).match(/[?&]id=([a-zA-Z0-9_-]+)/);
    if (m2 && String(url).indexOf('drive.google.com') !== -1 && String(url).indexOf('/folders/') === -1) {
      return m2[1];
    }
    return null;
  }

  function extractDriveFolderId(url) {
    var m = String(url).match(/\/folders\/([a-zA-Z0-9_-]+)/);
    return m ? m[1] : null;
  }

  function toDrivePreviewUrl(url) {
    var fileId = extractDriveFileId(url);
    if (fileId) return 'https://drive.google.com/file/d/' + fileId + '/preview';
    var folderId = extractDriveFolderId(url);
    if (folderId) return 'https://drive.google.com/embeddedfolderview?id=' + folderId + '#grid';
    return url;
  }

  function dataUrlToBlobUrl(dataUrl) {
    var parts = String(dataUrl).split(',');
    var mimeMatch = parts[0].match(/:(.*?);/);
    var mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
    var bstr = atob(parts[1]);
    var n = bstr.length;
    var u8 = new Uint8Array(n);
    while (n--) u8[n] = bstr.charCodeAt(n);
    return URL.createObjectURL(new Blob([u8], { type: mime }));
  }

  function renderPreviewContent(url) {
    var box = document.getElementById('filePreviewBox');
    var actions = document.getElementById('filePreviewActions');
    if (!box || !actions) return;

    if (activePreviewBlobUrl) {
      URL.revokeObjectURL(activePreviewBlobUrl);
      activePreviewBlobUrl = null;
    }

    var lower = String(url).toLowerCase();
    var isImage = isImageUrl(url);
    var driveId = extractDriveFileId(url);
    var driveFolderId = extractDriveFolderId(url);

    if (isImage) {
      box.innerHTML = '<img src="' + escapeHtml(getImageSrc(url)) + '" alt="ภาพเอกสารแนบ">';
      var imgEl = box.querySelector('img');
      if (imgEl && driveId) {
        // หากโหลดภาพจาก Drive ไม่ได้ (เช่นยังไม่ได้แชร์) ให้สลับไปใช้ตัวแสดงของ Drive
        imgEl.addEventListener('error', function () {
          box.innerHTML = '<iframe src="' + escapeHtml(toDrivePreviewUrl(url)) + '" title="ตัวอย่างไฟล์เอกสาร" allow="autoplay"></iframe>';
        });
      }
    } else if (lower.indexOf('data:application/pdf') === 0) {
      activePreviewBlobUrl = dataUrlToBlobUrl(url);
      box.innerHTML = '<iframe src="' + escapeHtml(activePreviewBlobUrl) + '" title="ตัวอย่างไฟล์ PDF"></iframe>';
    } else if (driveFolderId) {
      renderDriveFolderPreview(url, driveFolderId, box, actions);
      return;
    } else {
      var embedUrl = toDrivePreviewUrl(url);
      box.innerHTML = '<iframe src="' + escapeHtml(embedUrl) + '" title="ตัวอย่างไฟล์เอกสาร" allow="autoplay"></iframe>';
    }

    if (url.indexOf('data:') === 0) {
      actions.innerHTML = '<a class="btn btn-primary" href="' + escapeHtml(url) + '" download="document-attachment">ดาวน์โหลดไฟล์</a>';
    } else if (driveId) {
      var note = '<span style="font-size:12.5px;color:var(--text-muted);margin-right:auto;">' +
        'หากขึ้น 403/404 ให้ตรวจสอบว่าตั้งค่าแชร์ไฟล์เป็น <b>ทุกคนที่มีลิงก์ดูได้</b> หรือกดเปิดในแท็บใหม่</span>';
      var thumbUrl = 'https://drive.google.com/thumbnail?id=' + driveId + '&sz=w1600';
      actions.innerHTML = note +
        '<button type="button" class="btn btn-secondary" id="previewAsDriveImageBtn">แสดงเป็นรูปภาพ</button>' +
        '<a class="btn btn-primary" href="' + escapeHtml(url) + '" target="_blank" rel="noopener">เปิดในแท็บใหม่ (Google Drive)</a>';
      document.getElementById('previewAsDriveImageBtn').addEventListener('click', function () {
        box.innerHTML = '<img src="' + escapeHtml(thumbUrl) + '" alt="ภาพเอกสาร Google Drive">';
      });
    } else {
      actions.innerHTML = '<a class="btn btn-primary" href="' + escapeHtml(url) + '" target="_blank" rel="noopener">เปิดในแท็บใหม่</a>';
    }
  }

  async function renderDriveFolderPreview(url, folderId, box, actions) {
    if (isLiveMode()) {
      box.innerHTML = '<div style="color:#ffffff;padding:24px;text-align:center;">กำลังโหลดรายการไฟล์จาก Google Drive...</div>';
      actions.innerHTML = '<a class="btn btn-primary" href="' + escapeHtml(url) + '" target="_blank" rel="noopener">เปิดโฟลเดอร์ใน Google Drive</a>';
      try {
        var res = await callApi('listDriveFolderFiles', { folderId: folderId });
        var files = (res && res.files) ? res.files : [];
        if (files.length === 0) {
          box.innerHTML = '<div style="color:#ffffff;padding:24px;text-align:center;">ไม่พบไฟล์ในโฟลเดอร์ "' + escapeHtml(res.folderName || folderId) + '"</div>';
          return;
        }
        box.innerHTML =
          '<div style="width:100%;padding:16px;background:#f8fafc;color:#0f172a;max-height:60vh;overflow-y:auto;">' +
          '  <div style="font-weight:700;margin-bottom:10px;">โฟลเดอร์: ' + escapeHtml(res.folderName) + ' (' + files.length + ' ไฟล์)</div>' +
          '  <div style="display:flex;flex-direction:column;gap:8px;">' +
          files.map(function (f, i) {
            return '<div class="attachment-item">' +
              '<span class="attachment-name">&#128196; ' + escapeHtml(f.name) + '</span>' +
              '<div style="display:flex;gap:6px;">' +
              '  <button type="button" class="btn btn-sm btn-primary" data-folder-file="' + i + '">เปิดดู</button>' +
              '  <a class="btn btn-sm btn-secondary" href="' + escapeHtml(f.url) + '" target="_blank" rel="noopener">Drive</a>' +
              '</div></div>';
          }).join('') +
          '  </div></div>';
        box.querySelectorAll('[data-folder-file]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            var file = files[parseInt(btn.getAttribute('data-folder-file'), 10)];
            if (file) renderPreviewContent(file.thumbnailUrl || file.url);
          });
        });
        return;
      } catch (err) {
        // Fallback ด้านล่างหากเรียก API โฟลเดอร์ไม่ได้
      }
    }

    box.innerHTML =
      '<div style="padding:28px;text-align:center;color:#e2e8f0;max-width:560px;">' +
      '  <div style="font-size:34px;margin-bottom:8px;">&#128193;</div>' +
      '  <h4 style="margin:0 0 8px;color:#ffffff;">ลิงก์นี้เป็นโฟลเดอร์ Google Drive</h4>' +
      '  <p style="margin:0 0 12px;font-size:13.5px;color:#cbd5e1;word-break:break-all;">' + escapeHtml(url) + '</p>' +
      '  <p style="margin:0;font-size:13px;color:#fde68a;">' +
      '    ตอนนี้เว็บไซต์ยังทำงานใน <b>Demo Mode (Local)</b> จึงไม่สามารถดึงไฟล์ภายในโฟลเดอร์ Google Drive มาแสดงอัตโนมัติได้<br>' +
      '    กรุณากดปุ่ม <b>เปิดโฟลเดอร์ในแท็บใหม่</b> หรือนำไฟล์ภาพ/PDF จากเครื่องมาอัปโหลดโดยตรง หรือเชื่อมต่อ Google Apps Script ในหน้า <b>ตั้งค่าระบบ</b>' +
      '  </p>' +
      '</div>';

    actions.innerHTML =
      '<button type="button" class="btn btn-secondary" id="tryEmbedFolderBtn">ลองฝังรายการในหน้านี้</button>' +
      '<a class="btn btn-primary" href="' + escapeHtml(url) + '" target="_blank" rel="noopener">เปิดโฟลเดอร์ในแท็บใหม่ (Google Drive)</a>';

    document.getElementById('tryEmbedFolderBtn').addEventListener('click', function () {
      box.innerHTML = '<iframe src="https://drive.google.com/embeddedfolderview?id=' + escapeHtml(folderId) + '#grid" title="Google Drive Folder"></iframe>';
    });
  }

  function openFilePreview(urls, titleText) {
    var list = Array.isArray(urls) ? urls : parseFileUrls(urls);
    if (list.length === 0) {
      showToast('รายการนี้ไม่มีไฟล์แนบ', 'info');
      return;
    }

    document.getElementById('filePreviewTitle').textContent = titleText || 'เปิดดูภาพ / ไฟล์ PDF';
    var tabsEl = document.getElementById('filePreviewTabs');
    tabsEl.innerHTML = '';

    if (list.length > 1) {
      list.forEach(function (u, idx) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-sm ' + (idx === 0 ? 'btn-primary' : 'btn-secondary');
        btn.textContent = 'ไฟล์ที่ ' + (idx + 1);
        btn.addEventListener('click', function () {
          tabsEl.querySelectorAll('button').forEach(function (b) { b.className = 'btn btn-sm btn-secondary'; });
          btn.className = 'btn btn-sm btn-primary';
          renderPreviewContent(u);
        });
        tabsEl.appendChild(btn);
      });
    }

    renderPreviewContent(list[0]);
    openModal('filePreviewModal');
  }

  // =========================================================================
  // 8. Excel / CSV Export Helper
  // =========================================================================

  function exportToExcel(filename, title, headers, rows) {
    var ths = headers.map(function (h) {
      return '<th style="background:#0f2c59;color:#ffffff;padding:8px;border:1px solid #333;">' + escapeHtml(h) + '</th>';
    }).join('');

    var trs = rows.map(function (row) {
      var tds = row.map(function (cell) {
        return '<td style="padding:6px 8px;border:1px solid #999;mso-number-format:\'\\@\';">' + escapeHtml(cell) + '</td>';
      }).join('');
      return '<tr>' + tds + '</tr>';
    }).join('');

    var html = [
      '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">',
      '<head><meta charset="utf-8"></head>',
      '<body>',
      '<h3>' + escapeHtml(title) + '</h3>',
      '<table border="1" cellspacing="0" cellpadding="4">',
      '<thead><tr>' + ths + '</tr></thead>',
      '<tbody>' + trs + '</tbody>',
      '</table>',
      '</body></html>'
    ].join('');

    var blob = new Blob(['\uFEFF' + html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
    var link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename.endsWith('.xls') ? filename : filename + '.xls';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(link.href);
  }

  // =========================================================================
  // 9. Shared Register Page Controller (ใช้ร่วมกันระหว่าง ทะเบียนรับ และ ทะเบียนส่ง)
  // =========================================================================

  function mountRegisterPage(cfg) {
    var isSend = cfg.docType === 'SEND';
    var dateField = isSend ? 'SEND_DATE' : 'RECEIVE_DATE';
    var listAction = isSend ? 'getSendList' : 'getReceiveList';
    var deleteAction = isSend ? 'deleteSend' : 'deleteReceive';
    var currentRows = [];
    var nextRegisterNo = '';

    async function loadRows() {
      var tbody = document.getElementById('registerTableBody');
      if (tbody) {
        tbody.innerHTML = '<tr><td colspan="8" class="empty-state">กำลังโหลดข้อมูล...</td></tr>';
      }

      var filters = {
        registerNo: document.getElementById('filterRegNo').value.trim(),
        subject: document.getElementById('filterSubject').value.trim(),
        bookFrom: document.getElementById('filterBookFrom').value.trim(),
        status: document.getElementById('filterStatus').value,
        dateFrom: document.getElementById('filterDateFrom').value,
        dateTo: document.getElementById('filterDateTo').value
      };

      try {
        var res = await callApi(listAction, filters);
        currentRows = res.items || [];
        nextRegisterNo = res.nextRegisterNo || '';
        var countEl = document.getElementById('registerCountBadge');
        if (countEl) countEl.textContent = currentRows.length + ' รายการ';
        renderRows();
      } catch (err) {
        showToast(err.message, 'error');
        if (tbody) {
          tbody.innerHTML = '<tr><td colspan="8" class="empty-state">ไม่สามารถโหลดข้อมูลได้</td></tr>';
        }
      }
    }

    function renderRows() {
      var tbody = document.getElementById('registerTableBody');
      if (!tbody) return;

      if (currentRows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" class="empty-state">ไม่พบรายการหนังสือตามเงื่อนไขที่ค้นหา</td></tr>';
        return;
      }

      tbody.innerHTML = currentRows.map(function (r) {
        var files = parseFileUrls(r.FILE_URL);
        var firstImg = files.filter(isImageUrl)[0];
        var thumbHtml = firstImg
          ? '<img class="row-thumb" src="' + escapeHtml(getImageSrc(firstImg, 160)) + '" alt="" loading="lazy" data-view-id="' + escapeHtml(r.ID) + '">'
          : '';
        var fileBtn = files.length > 0
          ? '<div class="file-cell">' + thumbHtml + '<button type="button" class="btn btn-sm btn-secondary" data-view-id="' + escapeHtml(r.ID) + '">ดูไฟล์ (' + files.length + ')</button></div>'
          : '<span style="color:var(--text-muted);font-size:12.5px;">ไม่มีไฟล์</span>';

        return [
          '<tr>',
          '  <td class="reg-no">' + escapeHtml(r.REGISTER_NO) + '</td>',
          '  <td>' + formatThaiDate(r[dateField]) + '<br><small style="color:var(--text-muted);">ลงวันที่ ' + formatThaiDate(r.BOOK_DATE) + '</small></td>',
          '  <td>' + escapeHtml(r.BOOK_FROM) + '</td>',
          '  <td class="subject-cell"><div class="subject-title">' + escapeHtml(r.SUBJECT) + '</div>' +
               (r.REMARK ? '<div class="subject-remark">หมายเหตุ: ' + escapeHtml(r.REMARK) + '</div>' : '') + '</td>',
          '  <td>' + escapeHtml(r.BOOK_TO) + '</td>',
          '  <td>' + getStatusBadge(r.STATUS) + '</td>',
          '  <td>' + fileBtn + '</td>',
          '  <td style="white-space:nowrap;">',
          '    <button type="button" class="btn btn-sm btn-secondary" data-edit-id="' + escapeHtml(r.ID) + '">แก้ไข</button>',
          '    <button type="button" class="btn btn-sm btn-danger" data-delete-id="' + escapeHtml(r.ID) + '">ลบ</button>',
          '  </td>',
          '</tr>'
        ].join('');
      }).join('');

      tbody.querySelectorAll('[data-view-id]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var row = currentRows.find(function (x) { return x.ID === btn.getAttribute('data-view-id'); });
          if (row) openFilePreview(row.FILE_URL, 'เอกสารแนบ: ' + row.REGISTER_NO + ' - ' + row.SUBJECT);
        });
      });

      tbody.querySelectorAll('[data-edit-id]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var row = currentRows.find(function (x) { return x.ID === btn.getAttribute('data-edit-id'); });
          if (row) {
            openDocModal({ docType: cfg.docType, record: row, nextRegisterNo: nextRegisterNo, onSaved: loadRows });
          }
        });
      });

      tbody.querySelectorAll('[data-delete-id]').forEach(function (btn) {
        btn.addEventListener('click', async function () {
          var row = currentRows.find(function (x) { return x.ID === btn.getAttribute('data-delete-id'); });
          if (!row) return;
          if (!confirm('ยืนยันการลบหนังสือเลขทะเบียน "' + row.REGISTER_NO + '" ใช่หรือไม่?')) return;
          try {
            await callApi(deleteAction, { id: row.ID });
            showToast('ลบรายการเรียบร้อยแล้ว', 'success');
            loadRows();
          } catch (err) {
            if (err.code === 'NO_RESPONSE') {
              showToast('ส่งคำสั่งลบแล้วแต่ไม่ได้รับคำตอบ กำลังโหลดรายการใหม่เพื่อตรวจสอบ', 'warning');
              setTimeout(loadRows, 1500);
            } else {
              showToast(err.message, 'error');
            }
          }
        });
      });
    }

    document.getElementById('addDocBtn').addEventListener('click', function () {
      openDocModal({ docType: cfg.docType, nextRegisterNo: nextRegisterNo, onSaved: loadRows });
    });

    document.getElementById('searchForm').addEventListener('submit', function (e) {
      e.preventDefault();
      loadRows();
    });

    document.getElementById('resetFilterBtn').addEventListener('click', function () {
      document.getElementById('searchForm').reset();
      loadRows();
    });

    loadRows();
  }

  // Expose Public API
  global.App = {
    THAI_MONTHS_FULL: THAI_MONTHS_FULL,
    THAI_MONTHS_SHORT: THAI_MONTHS_SHORT,
    STATUS_OPTIONS: STATUS_OPTIONS,
    escapeHtml: escapeHtml,
    formatThaiDate: formatThaiDate,
    formatThaiDateTime: formatThaiDateTime,
    todayIso: todayIso,
    getStatusBadge: getStatusBadge,
    parseFileUrls: parseFileUrls,
    showToast: showToast,
    getGasUrl: getGasUrl,
    setGasUrl: setGasUrl,
    isLiveMode: isLiveMode,
    getCurrentUser: getCurrentUser,
    callApi: callApi,
    initShell: initShell,
    openDocModal: openDocModal,
    openFilePreview: openFilePreview,
    exportToExcel: exportToExcel,
    mountRegisterPage: mountRegisterPage
  };
})(window);
