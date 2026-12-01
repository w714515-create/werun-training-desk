/**
 * WERUN 训练台 · Client 侧
 *
 * 在左侧栏注册「WERUN 训练」入口，主面板以 iframe 承载 /werun/index.html。
 * 应用是自成一体的黑白极简产品（自带主题与深色模式），故用 iframe 全屏嵌入。
 */
window.__ModuleLoader__.load({
  id: '@local/werun',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'werun.panel'
    const PANEL_ID = 'werun'

    const zh = {
      panel: 'WERUN 训练',
      title: 'WERUN 训练台',
      subtitle: '黑白极简跑步训练软件：数据图表、周期化课表、COROS 一键直推课表到手表。',
    }
    const en = {
      panel: 'WERUN Training',
      title: 'WERUN Training Desk',
      subtitle: 'Minimal black-and-white running training software: analytics, periodized plans, one-click COROS workout push.',
    }

    function WerunIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 20
      return h('svg', {
        viewBox: '0 0 36 36',
        width: size,
        height: size,
        'aria-hidden': true,
        style: { display: 'block' },
      },
        h('circle', {
          cx: 18, cy: 18, r: 13,
          fill: 'none', stroke: '#0b0b0b', strokeWidth: 2.2,
        }),
        h('path', {
          d: 'M13.5 12.5h3l1.8 6 2.2-4.2 2 3.2h2',
          fill: 'none', stroke: '#0b0b0b', strokeWidth: 2,
          strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
      )
    }

    function WerunPanel() {
      return h('div', {
        style: {
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          background: '#ffffff',
        },
      },
        h('iframe', {
          src: '/werun/index.html',
          title: 'WERUN 训练',
          style: {
            flex: 1,
            width: '100%',
            height: '100%',
            border: 'none',
            display: 'block',
            background: '#ffffff',
          },
        }),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'werun: locale dictionaries')
        const t = ctx.locale.bind(NS)
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 21,
          locale: NS,
          label: () => t('panel'),
        }, WerunIcon))
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({ t }),
        }, WerunPanel))
      },
    }
  },
})
