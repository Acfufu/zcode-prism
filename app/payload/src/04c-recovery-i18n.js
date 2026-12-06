  /* ---- thought recovery wording (T4) ------------------------------------
   * merged into UI_I18N instead of living inside 04-i18n-format.js, which sits
   * at the 1200-line module ratchet. uiT reads UI_I18N at call time, so a later
   * fragment may extend either pack; nothing renders before boot() runs. */
  var ZP_RECOVERY_I18N = {
    en: {
      thDiagLocal: 'local gateway',
      thDiagUpstream: 'upstream service',
      thDiagUpIdle: 'no issue seen',
      thDiagRetry: 'retry now',
      thDiagRetryTip: 're-asks the stopped cycle with queued reasoning text only — never a test string',
      thHintWait: 'waiting on the upstream · resumes on its own',
      thHintStop: 'channel stopped · click to retry',
      thHintLost: 'subtitle channel unavailable',
      thHintRetrying: 'retrying…',
      thRetryNone: 'nothing left to translate',
      thRetryStale: 'that recovery cycle already closed',
      thRetryWait: 'the upstream is still inside its wait window',
      thRetryStop: 'still out of recovery rounds',
      thRetryFail: 'the retry request failed'
    },
    zh: {
      thDiagLocal: '本地网关',
      thDiagUpstream: '上游服务',
      thDiagUpIdle: '未见异常',
      thDiagRetry: '立即重试',
      thDiagRetryTip: '只重发本轮已排队的原文，不会发送测试文本',
      thHintWait: '等待上游 · 稍后自动继续',
      thHintStop: '通道已停 · 点此重试',
      thHintLost: '字幕通道不可用',
      thHintRetrying: '重试中…',
      thRetryNone: '没有待译内容',
      thRetryStale: '该恢复周期已结束',
      thRetryWait: '上游仍在等待窗口内',
      thRetryStop: '恢复轮次仍未放开',
      thRetryFail: '重试请求失败'
    }
  };
  var zpMergeI18n = function (pack) {
    for (var lg in pack) {
      if (!Object.prototype.hasOwnProperty.call(pack, lg) || !UI_I18N[lg]) continue;
      for (var k in pack[lg]) {
        if (Object.prototype.hasOwnProperty.call(pack[lg], k)) UI_I18N[lg][k] = pack[lg][k];
      }
    }
  };
  zpMergeI18n(ZP_RECOVERY_I18N);
