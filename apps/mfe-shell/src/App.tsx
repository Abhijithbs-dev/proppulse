import React, { useEffect, useState } from 'react';
import {
  Linking,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import {
  PropPulseTheme,
  getScreenClass,
  type JwtUserContext,
} from '@proppulse/shared';
import { GatePassMfe } from '@proppulse/mfe-gatepass';
import { MaintenanceMfe } from '@proppulse/mfe-maintenance';
import { RentMfe } from '@proppulse/mfe-rent';
import { AdminUsersPanel } from './AdminUsersPanel';
import { Pale3DBackdrop } from './Pale3DBackdrop';
import { RadixIcon, type RadixIconName } from './RadixIcon';

const BFF_BASE_URL =
  Platform.OS === 'android' ? 'http://10.0.2.2:4000' : 'http://localhost:4000';
const BFF_WS_URL =
  Platform.OS === 'android' ? 'ws://10.0.2.2:4000/bff/ws' : 'ws://localhost:4000/bff/ws';

type ActiveTab = 'MAINTENANCE' | 'GATEPASS' | 'RENT' | 'COPILOT' | 'PEOPLE' | 'OPS';

const BASE_NAV_ITEMS: Array<{
  id: ActiveTab;
  label: string;
  shortLabel: string;
  eyebrow: string;
  icon: RadixIconName;
  adminOnly?: boolean;
}> = [
  { id: 'MAINTENANCE', label: 'Repairs & Scheduler', shortLabel: 'Repairs', eyebrow: 'WORKFLOW 01', icon: 'gear' },
  { id: 'GATEPASS', label: 'Gate & Packages', shortLabel: 'Gate', eyebrow: 'WORKFLOW 02', icon: 'lock' },
  { id: 'RENT', label: 'Rent & AI Audit', shortLabel: 'Rent', eyebrow: 'WORKFLOW 03', icon: 'reader' },
  { id: 'COPILOT', label: 'AI Copilot', shortLabel: 'Copilot', eyebrow: 'AGENTIC AI', icon: 'lightning' },
  { id: 'PEOPLE', label: 'People & Roles', shortLabel: 'People', eyebrow: 'ADMIN DIRECTORY', icon: 'people', adminOnly: true },
  { id: 'OPS', label: 'Observability & Ops', shortLabel: 'Ops', eyebrow: 'SYSTEMS', icon: 'activity' },
];

const C = PropPulseTheme.colors;
const R = PropPulseTheme.radii;

export function App() {
  const { width } = useWindowDimensions();
  const screenClass = getScreenClass(width);
  const isDesktop = screenClass === 'desktop';

  // Auth / Sign-In State
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<JwtUserContext | null>(null);
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginLoading, setLoginLoading] = useState(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>('MAINTENANCE');
  const [wsBanner, setWsBanner] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);

  const [copilotQuery, setCopilotQuery] = useState('Create a 2-hour delivery pass for Amazon');
  const [copilotResponse, setCopilotResponse] = useState<{
    answer: string;
    toolExecuted: string | null;
    data?: Record<string, unknown> | null;
  } | null>(null);
  const [copilotLoading, setCopilotLoading] = useState(false);

  async function handleSignIn(overrideUser?: string, overridePass?: string) {
    setLoginLoading(true);
    setLoginError(null);
    try {
      const resp = await fetch(`${BFF_BASE_URL}/bff/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          username: (overrideUser ?? loginUsername).trim(),
          password: overridePass ?? loginPassword,
        }),
      });
      const data = (await resp.json()) as {
        token?: string;
        user?: JwtUserContext;
        error?: string;
      };
      if (!resp.ok || !data.token || !data.user) {
        setLoginError(data.error ?? 'Sign-in failed');
        return;
      }
      setToken(data.token);
      setUser(data.user);
      setActiveTab(data.user.role === 'GUARD' ? 'GATEPASS' : 'MAINTENANCE');
      setWsBanner(`Signed in as ${data.user.name} (${data.user.role})`);
    } catch {
      setLoginError('Cannot reach PropPulse BFF (:4000). Ensure backend services are running.');
    } finally {
      setLoginLoading(false);
    }
  }

  function handleSignOut() {
    setToken(null);
    setUser(null);
    setLoginUsername('');
    setLoginPassword('');
    setLoginError(null);
    setWsBanner(null);
    setCopilotQuery('Create a 2-hour delivery pass for Amazon');
    setCopilotResponse(null);
    setActiveTab('MAINTENANCE');
  }

  useEffect(() => {
    if (typeof WebSocket === 'undefined' || !token) return;
    const ws = new WebSocket(`${BFF_WS_URL}?token=${encodeURIComponent(token)}`);
    ws.onopen = () => setWsConnected(true);
    ws.onclose = () => setWsConnected(false);
    ws.onmessage = (event) => {
      try {
        const parsed = JSON.parse(String(event.data)) as {
          eventType?: string;
          payload?: Record<string, unknown>;
        };
        setWsBanner(
          `[LIVE RabbitMQ → WS] ${parsed.eventType ?? 'event'}: ${JSON.stringify(parsed.payload ?? {})}`,
        );
      } catch {
        setWsBanner(String(event.data));
      }
    };
    return () => {
      setWsConnected(false);
      ws.close();
    };
  }, [token]);

  async function askCopilot(promptText?: string) {
    if (!token) return;
    const q = promptText ?? copilotQuery;
    setCopilotLoading(true);
    try {
      const resp = await fetch(`${BFF_BASE_URL}/bff/copilot/query`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ query: q }),
      });
      const data = (await resp.json()) as {
        answer?: string;
        toolExecuted?: string | null;
        data?: Record<string, unknown> | null;
        error?: string;
      };
      setCopilotResponse(
        data.error
          ? { answer: `Error: ${data.error}`, toolExecuted: null, data: null }
          : {
              answer: data.answer ?? '',
              toolExecuted: data.toolExecuted ?? null,
              data: data.data ?? null,
            },
      );
    } catch {
      setCopilotResponse({ answer: 'Copilot request failed.', toolExecuted: null, data: null });
    } finally {
      setCopilotLoading(false);
    }
  }

  async function simulateAdminError() {
    if (!token) return;
    const resp = await fetch(`${BFF_BASE_URL}/bff/debug/simulate-error`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    });
    const data = (await resp.json()) as { error?: string };
    setWsBanner(`Simulated 500 response (${resp.status}): ${data.error ?? 'done'}`);
  }

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    if (!document.getElementById('pp-apple-font-css')) {
      const styleEl = document.createElement('style');
      styleEl.id = 'pp-apple-font-css';
      styleEl.textContent = `
        @import url('https://fonts.googleapis.com/css2?family=Baskervville:ital@0;1&family=Hanken+Grotesk:wght@400;500;600;700&family=JetBrains+Mono:wght@400;600&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap');
        html, body {
          overflow-x: clip;
          scrollbar-color: #8C6D38 #F3EBDD;
        }
        html, body, input, textarea, button {
          font-family: ${PropPulseTheme.typography.sansFamily};
          -webkit-font-smoothing: antialiased;
        }
        ::selection {
          background: rgba(53, 21, 31, 0.16);
          color: #220C13;
        }
        [data-glass="true"] {
          backdrop-filter: blur(20px) saturate(180%);
          -webkit-backdrop-filter: blur(20px) saturate(180%);
        }
      `;
      document.head.appendChild(styleEl);
    }
  }, []);

  // ============================================================================
  // 1. SIGN-IN VIEW (Editorial Folio + Ivory Ledger Spread)
  // ============================================================================
  if (!token || !user) {
    const isSpreadWide = width >= 820;
    return (
      <SafeAreaView style={styles.folioRoot}>
        <StatusBar style="light" />
        <ScrollView contentContainerStyle={styles.folioScroll}>
          <View style={[styles.archiveSpread, isSpreadWide && styles.archiveSpreadWide]}>
            {/* Left Folio Cover (Deep Wine) */}
            <View style={[styles.folioPanel, isSpreadWide && styles.folioPanelWide]}>
              <View style={styles.folioHero}>
                <Text style={styles.folioTitle}>
                  Enter the{'\n'}
                  <Text style={styles.folioTitleItalic}>PropPulse</Text> Portal.
                </Text>
                <View style={styles.folioRule} />
                <Text style={styles.folioCopy}>
                  Maintenance scheduling, single-use gate passes, and unit ledgers for residents
                  and staff.
                </Text>
              </View>
            </View>

            {/* Right Ivory Ledger Form */}
            <View style={[styles.ledgerPanel, isSpreadWide && styles.ledgerPanelWide]}>
              <View style={styles.ledgerStage}>
                <Text style={styles.ledgerHeading}>Sign In</Text>
                <Text style={styles.ledgerLead}>
                  Enter your username and password to continue.
                </Text>

                {loginError ? (
                  <View style={styles.ledgerErrorBox}>
                    <Text style={styles.ledgerErrorText}>{loginError}</Text>
                  </View>
                ) : null}

                <View style={styles.ledgerFieldGroup}>
                  <Text style={styles.ledgerLabel}>USERNAME</Text>
                  <TextInput
                    style={styles.ledgerInput}
                    value={loginUsername}
                    onChangeText={setLoginUsername}
                    autoCapitalize="none"
                    placeholder="Enter username"
                    placeholderTextColor="#724E59"
                  />
                </View>

                <View style={styles.ledgerFieldGroup}>
                  <Text style={styles.ledgerLabel}>PASSWORD</Text>
                  <View style={styles.ledgerPasswordRow}>
                    <TextInput
                      style={[styles.ledgerInput, styles.flex1]}
                      value={loginPassword}
                      onChangeText={setLoginPassword}
                      secureTextEntry={!showPassword}
                      placeholder="Enter your password"
                      placeholderTextColor="#724E59"
                    />
                    <TouchableOpacity
                      style={styles.ledgerTogglePw}
                      onPress={() => setShowPassword((v) => !v)}
                    >
                      <Text style={styles.ledgerTogglePwText}>
                        {showPassword ? 'Hide' : 'Show'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>

                <TouchableOpacity
                  style={styles.ledgerSubmitBtn}
                  disabled={loginLoading}
                  onPress={() => void handleSignIn()}
                >
                  <Text style={styles.ledgerSubmitText}>
                    {loginLoading ? 'SIGNING IN...' : 'SIGN IN  →'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  // ============================================================================
  // 2. AUTHENTICATED APPLICATION SHELL
  // ============================================================================
  const navItems = BASE_NAV_ITEMS.filter((item) => !item.adminOnly || user.role === 'ADMIN');
  const activeNav = navItems.find((n) => n.id === activeTab) ?? navItems[0]!;

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style={isDesktop ? 'dark' : 'light'} />
      <Pale3DBackdrop activeScene={activeTab} />

      <View style={[styles.shellContainer, isDesktop && styles.shellDesktop]}>
        {isDesktop ? (
          <View style={styles.sidebarRail}>
            <View style={styles.railBrandBlock}>
              <Text style={styles.railEyebrow}>CRESTWOOD RESIDENCY</Text>
              <Text style={styles.railBrand}>PropPulse</Text>
              <View style={styles.railRule} />
              <Text style={styles.railSub}>Resident & Facility Ops</Text>
            </View>

            <View style={styles.railSection}>
              <Text style={styles.railLabel}>FOLIO SECTIONS</Text>
              {navItems.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <TouchableOpacity
                    key={tab.id}
                    style={[styles.railNavItem, active && styles.railNavItemActive]}
                    onPress={() => setActiveTab(tab.id)}
                  >
                    <View style={[styles.railIndicator, active && styles.railIndicatorActive]} />
                    <RadixIcon
                      name={tab.icon}
                      color={active ? C.accentBrassLight : C.textOnWineMuted}
                      size={16}
                    />
                    <View style={styles.railNavTextWrap}>
                      <Text style={[styles.railNavEyebrow, active && styles.railNavEyebrowActive]}>
                        {tab.eyebrow}
                      </Text>
                      <Text style={[styles.railNavText, active && styles.railNavTextActive]}>
                        {tab.label}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={styles.railFooter}>
              <View style={styles.userCard}>
                <Text style={styles.userCardName} numberOfLines={1}>
                  {user.name}
                </Text>
                <Text style={styles.userCardMeta} numberOfLines={1}>
                  {user.role}
                  {user.specialty ? ` • ${user.specialty}` : ''}
                </Text>
              </View>
              <TouchableOpacity style={styles.signOutBtn} onPress={handleSignOut}>
                <Text style={styles.signOutText}>SIGN OUT / SWITCH ACCOUNT</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <View style={styles.mobileHeader}>
            <View style={styles.brandRow}>
              <View>
                <Text style={styles.mobileBrand}>PropPulse</Text>
                <Text style={styles.mobileSubtitle} numberOfLines={1}>
                  {user.name} • {user.role}
                </Text>
              </View>
              <View style={styles.mobileHeaderActions}>
                <View style={[styles.wsPill, wsConnected ? styles.wsPillOn : styles.wsPillOff]}>
                  <Text style={[styles.wsPillText, !wsConnected && styles.wsPillTextOff]}>
                    {wsConnected ? 'WS LIVE' : 'OFFLINE'}
                  </Text>
                </View>
                <TouchableOpacity style={styles.signOutPill} onPress={handleSignOut}>
                  <Text style={styles.signOutText}>Sign Out</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        )}

        <View style={styles.mainColumn}>
          {isDesktop ? (
            <View style={styles.topBar}>
              <View style={styles.topBarInner}>
                <View>
                  <Text style={styles.eyebrow}>{activeNav.eyebrow}</Text>
                  <Text style={styles.topBarTitle}>{activeNav.label}</Text>
                </View>
                <View style={styles.topBarRight}>
                  <View style={[styles.wsPill, wsConnected ? styles.wsPillOn : styles.wsPillOff]}>
                    <Text style={[styles.wsPillText, !wsConnected && styles.wsPillTextOff]}>
                      {wsConnected ? 'RABBITMQ WS LIVE' : 'WS CONNECTING'}
                    </Text>
                  </View>
                </View>
              </View>
            </View>
          ) : null}

          {wsBanner ? (
            <View style={styles.wsBanner}>
              <Text style={styles.wsText} numberOfLines={2}>
                {wsBanner}
              </Text>
              <TouchableOpacity style={styles.wsDismiss} onPress={() => setWsBanner(null)}>
                <Text style={styles.wsDismissText}>Dismiss</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          <View style={styles.body}>
            <View style={styles.centeredCanvas}>
              {activeTab === 'MAINTENANCE' ? (
                <MaintenanceMfe
                  bffBaseUrl={BFF_BASE_URL}
                  token={token}
                  user={user}
                  onNotify={(m) => setWsBanner(m)}
                />
              ) : null}
              {activeTab === 'GATEPASS' ? (
                <GatePassMfe
                  bffBaseUrl={BFF_BASE_URL}
                  token={token}
                  user={user}
                  onNotify={(m) => setWsBanner(m)}
                />
              ) : null}
              {activeTab === 'RENT' ? (
                <RentMfe
                  bffBaseUrl={BFF_BASE_URL}
                  token={token}
                  onNotify={(m) => setWsBanner(m)}
                />
              ) : null}
              {activeTab === 'PEOPLE' && user.role === 'ADMIN' ? (
                <AdminUsersPanel
                  bffBaseUrl={BFF_BASE_URL}
                  token={token}
                  onNotify={(m) => setWsBanner(m)}
                />
              ) : null}
              {activeTab === 'COPILOT' ? (
                <ScrollView style={styles.panel} contentContainerStyle={styles.panelContent}>
                  <View style={styles.bezelOuter}>
                    <View style={styles.bezelInner}>
                      <Text style={styles.eyebrow}>ZERO-TRUST JWT BOUND</Text>
                      <Text style={styles.panelTitle}>Resident AI Copilot</Text>
                      <Text style={styles.muted}>
                        Natural-language actions execute strictly within your authenticated unit and
                        role scope.
                      </Text>

                      <View style={styles.chipGroup}>
                        {[
                          'Create a 2-hour delivery pass for Amazon',
                          'Report a leaking bathroom tap',
                          'Check my waiting packages',
                          'Show my unpaid rent invoices',
                          'Analyze unnecessary payments in Dec 2026',
                          'Show my repair ticket status',
                        ].map((chip) => (
                          <TouchableOpacity
                            key={chip}
                            style={styles.promptChip}
                            onPress={() => {
                              setCopilotQuery(chip);
                              void askCopilot(chip);
                            }}
                          >
                            <Text style={styles.promptChipText}>{chip}</Text>
                          </TouchableOpacity>
                        ))}
                      </View>

                      <Text style={styles.inputLabel}>COMMAND PROMPT</Text>
                      <TextInput
                        style={styles.input}
                        value={copilotQuery}
                        onChangeText={setCopilotQuery}
                        placeholder="Ask PropPulse Copilot..."
                        placeholderTextColor={C.textPlaceholder}
                      />
                      <TouchableOpacity
                        style={styles.primaryBtn}
                        disabled={copilotLoading}
                        onPress={() => void askCopilot()}
                      >
                        <Text style={styles.primaryBtnText}>
                          {copilotLoading ? 'EXECUTING...' : 'RUN COPILOT ACTION  →'}
                        </Text>
                      </TouchableOpacity>

                      {copilotResponse ? (
                        <View style={styles.responseBox}>
                          <View style={styles.brandRow}>
                            <Text style={styles.eyebrow}>COPILOT OUTPUT</Text>
                            {copilotResponse.toolExecuted ? (
                              <Text style={styles.toolBadge}>{copilotResponse.toolExecuted}</Text>
                            ) : null}
                          </View>
                          <Text style={styles.responseText}>{copilotResponse.answer}</Text>
                          {copilotResponse.data ? (
                            <Text selectable style={styles.dataPreview} numberOfLines={8}>
                              {JSON.stringify(copilotResponse.data, null, 2)}
                            </Text>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  </View>
                </ScrollView>
              ) : null}
              {activeTab === 'OPS' ? (
                <ScrollView style={styles.panel} contentContainerStyle={styles.panelContent}>
                  <View style={[styles.bentoGrid, isDesktop && styles.bentoRow]}>
                    <View style={[styles.bezelOuter, isDesktop && styles.flex1]}>
                      <View style={styles.bezelInner}>
                        <Text style={styles.eyebrow}>CRITERIA 3 & 8</Text>
                        <Text style={styles.panelTitle}>Observability & API Docs</Text>
                        <Text style={styles.muted}>
                          Inspect live OpenAPI contracts, Prometheus metrics, and Grafana
                          dashboards.
                        </Text>
                        <TouchableOpacity
                          style={styles.secondaryBtn}
                          onPress={() => void Linking.openURL(`${BFF_BASE_URL}/bff/docs`)}
                        >
                          <Text style={styles.secondaryBtnText}>
                            Open Swagger / OpenAPI (/bff/docs) ↗
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.secondaryBtn}
                          onPress={() => void Linking.openURL('http://localhost:3001')}
                        >
                          <Text style={styles.secondaryBtnText}>
                            Open Grafana Dashboard (:3001) ↗
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.secondaryBtn}
                          onPress={() => void Linking.openURL('http://localhost:9090/alerts')}
                        >
                          <Text style={styles.secondaryBtnText}>
                            Open Prometheus Alerts (:9090) ↗
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>

                    <View style={[styles.bezelOuter, isDesktop && styles.flex1]}>
                      <View style={styles.bezelInner}>
                        <Text style={styles.eyebrow}>ALERTING DRILL</Text>
                        <Text style={styles.panelTitle}>Controlled Error Simulation</Text>
                        <Text style={styles.muted}>
                          Triggers an admin-gated HTTP 500 on /bff/debug/simulate-error to verify
                          HighErrorRate alerting.
                        </Text>
                        {user.role === 'ADMIN' ? (
                          <TouchableOpacity
                            style={styles.dangerBtn}
                            onPress={() => void simulateAdminError()}
                          >
                            <Text style={styles.primaryBtnText}>
                              Simulate 500 Error (Trigger Grafana Alert)
                            </Text>
                          </TouchableOpacity>
                        ) : (
                          <View style={styles.infoBox}>
                            <Text style={styles.muted}>
                              Sign in with the ADMIN account (admin) to enable the 500 alert
                              simulation trigger.
                            </Text>
                          </View>
                        )}
                      </View>
                    </View>
                  </View>
                </ScrollView>
              ) : null}
            </View>
          </View>

          {!isDesktop ? (
            <View style={styles.tabBar}>
              {navItems.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <TouchableOpacity
                    key={tab.id}
                    style={[styles.tabBtn, active && styles.tabBtnActive]}
                    onPress={() => setActiveTab(tab.id)}
                  >
                    <RadixIcon
                      name={tab.icon}
                      color={active ? C.accentBrassLight : C.textOnWineMuted}
                      size={15}
                    />
                    <Text style={[styles.tabText, active && styles.tabTextActive]} numberOfLines={1}>
                      {tab.shortLabel}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          ) : null}
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  // Editorial Folio + Ivory Ledger Sign-In Styles
  folioRoot: { flex: 1, backgroundColor: '#1B090F' },
  folioScroll: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  archiveSpread: {
    width: '100%',
    maxWidth: 480,
    borderWidth: 1,
    borderColor: 'rgba(185, 154, 99, 0.34)',
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: '#35151F',
  },
  archiveSpreadWide: {
    maxWidth: 940,
    flexDirection: 'row',
    minHeight: 540,
  },
  folioPanel: {
    backgroundColor: '#35151F',
    padding: 26,
    justifyContent: 'center',
    gap: 20,
  },
  folioPanelWide: {
    flex: 46,
    padding: 36,
  },
  folioHero: { paddingVertical: 16, gap: 16 },
  folioTitle: {
    fontFamily: Platform.OS === 'web' ? 'Baskervville, Georgia, serif' : undefined,
    fontSize: 36,
    lineHeight: 42,
    color: '#F3EBDD',
    letterSpacing: -0.4,
  },
  folioTitleItalic: {
    fontStyle: 'italic',
    color: '#D2B682',
  },
  folioRule: { width: 40, height: 1, backgroundColor: '#B99A63' },
  folioCopy: {
    fontSize: 14,
    lineHeight: 22,
    color: '#E7DCC8',
    maxWidth: 320,
  },
  ledgerPanel: {
    backgroundColor: '#F3EBDD',
    padding: 26,
    justifyContent: 'center',
    borderTopWidth: 1,
    borderTopColor: 'rgba(185, 154, 99, 0.34)',
    gap: 20,
  },
  ledgerPanelWide: {
    flex: 54,
    padding: 40,
    borderTopWidth: 0,
    borderLeftWidth: 1,
    borderLeftColor: 'rgba(185, 154, 99, 0.34)',
  },
  ledgerStage: { flex: 1, justifyContent: 'center', gap: 16 },
  ledgerHeading: {
    fontFamily: Platform.OS === 'web' ? 'Baskervville, Georgia, serif' : undefined,
    fontSize: 28,
    lineHeight: 34,
    color: '#220C13',
  },
  ledgerLead: { fontSize: 14, lineHeight: 21, color: '#5A3340' },
  ledgerErrorBox: {
    backgroundColor: '#F8E3E2',
    borderWidth: 1,
    borderColor: '#9E1C28',
    borderRadius: 3,
    padding: 10,
  },
  ledgerErrorText: { color: '#9E1C28', fontSize: 13, fontWeight: '600' },
  ledgerFieldGroup: { gap: 4 },
  ledgerLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.1,
    color: '#5A3340',
  },
  ledgerPasswordRow: { flexDirection: 'row', alignItems: 'center' },
  ledgerInput: {
    height: 44,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(115, 87, 40, 0.42)',
    backgroundColor: 'rgba(250, 245, 236, 0.65)',
    paddingHorizontal: 10,
    fontSize: 15,
    fontWeight: '500',
    color: '#35151F',
  },
  ledgerTogglePw: {
    height: 44,
    paddingHorizontal: 12,
    justifyContent: 'center',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(115, 87, 40, 0.42)',
    backgroundColor: 'rgba(250, 245, 236, 0.65)',
  },
  ledgerTogglePwText: { color: '#735728', fontSize: 12, fontWeight: '700' },
  ledgerSubmitBtn: {
    height: 48,
    backgroundColor: '#35151F',
    borderWidth: 1,
    borderColor: '#B99A63',
    borderRadius: 3,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  ledgerSubmitText: {
    color: '#F3EBDD',
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 1.2,
  },

  root: { flex: 1, backgroundColor: C.bgCanvas },
  authScroll: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 20,
    width: '100%',
  },
  authCardWrap: {
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
  },
  authTitle: { color: C.textPrimary, fontSize: 24, fontWeight: '800', letterSpacing: -0.4 },
  errorBox: {
    backgroundColor: C.dangerSubtle,
    borderWidth: 1,
    borderColor: C.danger,
    borderRadius: R.control,
    padding: 10,
  },
  errorText: { color: C.dangerText, fontSize: 13, fontWeight: '600' },

  shellContainer: { flex: 1, flexDirection: 'column', zIndex: 1 },
  shellDesktop: { flexDirection: 'row' },

  sidebarRail: {
    width: 256,
    backgroundColor: C.bgRail,
    borderRightWidth: 1,
    borderRightColor: C.borderBrassOnWine,
    padding: 20,
    justifyContent: 'space-between',
    gap: 20,
  },
  railBrandBlock: {
    gap: 6,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: C.borderBrassOnWine,
  },
  railEyebrow: { color: C.accentBrass, fontSize: 10, fontWeight: '600', letterSpacing: 1.6 },
  railBrand: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    color: C.textInverse,
    fontSize: 28,
    lineHeight: 32,
    letterSpacing: -0.3,
  },
  railRule: { width: 34, height: 1, backgroundColor: C.accentBrass, marginVertical: 2 },
  railSub: { color: C.textOnWineMuted, fontSize: 12 },
  railSection: { flex: 1, gap: 6 },
  railLabel: {
    color: C.accentBrass,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 1.5,
    marginBottom: 4,
  },
  railNavItem: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: 'transparent',
    gap: 10,
  },
  railNavItemActive: {
    backgroundColor: C.bgRailHover,
    borderColor: C.borderBrassOnWine,
  },
  railIndicator: { width: 2, height: 22, borderRadius: 1, backgroundColor: 'transparent' },
  railIndicatorActive: { backgroundColor: C.accentBrassLight },
  railNavTextWrap: { flex: 1 },
  railNavEyebrow: { color: C.accentBrass, fontSize: 9, fontWeight: '600', letterSpacing: 1.2 },
  railNavEyebrowActive: { color: C.accentBrassLight },
  railNavText: { color: C.textOnWineMuted, fontSize: 13, fontWeight: '500' },
  railNavTextActive: { color: C.textInverse, fontWeight: '700' },
  railFooter: { gap: 10, paddingTop: 14, borderTopWidth: 1, borderTopColor: C.borderBrassOnWine },
  userCard: {
    backgroundColor: C.bgRailDeep,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderBrassOnWine,
    padding: 10,
    gap: 2,
  },
  userCardName: { color: C.textInverse, fontSize: 13, fontWeight: '700' },
  userCardMeta: { color: C.accentBrassLight, fontSize: 11, fontWeight: '600', letterSpacing: 0.6 },
  signOutBtn: {
    minHeight: 38,
    backgroundColor: C.bgRailHover,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.accentBrass,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  signOutPill: {
    minHeight: 32,
    backgroundColor: C.bgRailHover,
    borderRadius: R.pill,
    borderWidth: 1,
    borderColor: C.accentBrass,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  signOutText: { color: C.textInverse, fontSize: 10, fontWeight: '700', letterSpacing: 0.9 },

  mobileHeader: {
    backgroundColor: C.bgRail,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: C.borderBrassOnWine,
  },
  mobileHeaderActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brandRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  mobileBrand: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    color: C.textInverse,
    fontSize: 22,
    lineHeight: 26,
    letterSpacing: -0.2,
  },
  mobileSubtitle: { color: C.accentBrassLight, fontSize: 11, fontWeight: '600', maxWidth: 200 },

  mainColumn: { flex: 1, minWidth: 0, backgroundColor: 'transparent' },
  topBar: {
    height: 70,
    backgroundColor: C.bgSurface,
    borderBottomWidth: 1,
    borderBottomColor: C.borderSubtle,
    justifyContent: 'center',
    paddingHorizontal: 24,
    ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(16px)' } as object) : {}),
  },
  topBarInner: {
    maxWidth: PropPulseTheme.breakpoints.contentMaxWidth,
    width: '100%',
    alignSelf: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  topBarTitle: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    color: C.textPrimary,
    fontSize: 22,
    lineHeight: 26,
    letterSpacing: -0.3,
  },
  topBarRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },

  roleChipActive: { backgroundColor: C.accentSolid, borderColor: C.accent },
  roleTextActive: { color: C.textPrimary },

  wsPill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: R.pill, borderWidth: 1 },
  wsPillOn: { backgroundColor: C.successSubtle, borderColor: C.success },
  wsPillOff: { backgroundColor: C.warningSubtle, borderColor: C.borderDefault },
  wsPillText: { color: C.successText, fontSize: 10, fontWeight: '700', letterSpacing: 1.0 },
  wsPillTextOff: { color: C.warningText },

  wsBanner: {
    backgroundColor: C.successSubtle,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: C.success,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  wsText: { color: C.successText, fontSize: 12, fontWeight: '600', flex: 1 },
  wsDismiss: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: R.control, backgroundColor: C.bgSurface },
  wsDismissText: { color: C.textSecondary, fontSize: 11, fontWeight: '700' },

  body: { flex: 1 },
  centeredCanvas: {
    flex: 1,
    width: '100%',
    maxWidth: 960,
    alignSelf: 'center',
  },
  eyebrow: { color: C.accent, fontSize: 10, fontWeight: '700', letterSpacing: 1.5 },
  muted: { color: C.textMuted, fontSize: 13.5, lineHeight: 20 },

  panel: { flex: 1, backgroundColor: 'transparent' },
  panelContent: { padding: 20, gap: 16 },
  bentoGrid: { gap: 16 },
  bentoRow: { flexDirection: 'row', alignItems: 'flex-start' },
  flex1: { flex: 1 },
  bezelOuter: {
    borderRadius: R.card,
    backgroundColor: C.bgSurface,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    shadowColor: '#220C13',
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 3 },
  },
  bezelInner: {
    padding: 18,
    gap: 12,
  },
  panelTitle: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    color: C.textPrimary,
    fontSize: 22,
    lineHeight: 28,
    letterSpacing: -0.2,
  },
  chipGroup: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  promptChip: {
    minHeight: 36,
    justifyContent: 'center',
    backgroundColor: C.bgCanvas,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: R.pill,
    borderWidth: 1,
    borderColor: C.borderDefault,
  },
  promptChipText: { color: C.textSecondary, fontSize: 12, fontWeight: '600' },
  inputLabel: { color: C.textMuted, fontSize: 11, fontWeight: '700', letterSpacing: 1.0 },
  input: {
    minHeight: PropPulseTheme.touch.minHeight,
    backgroundColor: C.bgInput,
    color: C.textPrimary,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    borderBottomWidth: 1.5,
    borderBottomColor: C.borderDefault,
    borderRadius: R.control,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  primaryBtn: {
    minHeight: PropPulseTheme.touch.minHeight,
    backgroundColor: C.accentSolid,
    borderWidth: 1,
    borderColor: C.accentBrass,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: R.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: C.textInverse, fontWeight: '700', fontSize: 12, letterSpacing: 1.0 },
  secondaryBtn: {
    minHeight: PropPulseTheme.touch.minHeight,
    backgroundColor: C.bgInput,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderDefault,
    justifyContent: 'center',
  },
  secondaryBtnText: { color: C.textSecondary, fontWeight: '600', fontSize: 13 },
  dangerBtn: {
    minHeight: PropPulseTheme.touch.minHeight,
    backgroundColor: C.dangerSolid,
    borderWidth: 1,
    borderColor: C.accentBrass,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: R.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoBox: {
    backgroundColor: C.bgCanvas,
    borderRadius: R.control,
    padding: 12,
    borderWidth: 1,
    borderColor: C.borderSubtle,
  },
  responseBox: {
    backgroundColor: C.bgCanvas,
    padding: 14,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.accentBorder,
    gap: 6,
  },
  responseText: { color: C.textPrimary, fontSize: 13.5, lineHeight: 20, fontWeight: '500' },
  toolBadge: {
    color: C.accent,
    fontSize: 10,
    fontWeight: '700',
    backgroundColor: C.accentSubtle,
    borderWidth: 1,
    borderColor: C.borderDefault,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: R.pill,
    overflow: 'hidden',
  },
  dataPreview: {
    color: C.textMuted,
    fontSize: 11,
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.monoFamily : 'monospace',
    backgroundColor: C.bgInput,
    padding: 10,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderSubtle,
  },

  tabBar: {
    flexDirection: 'row',
    backgroundColor: C.bgRail,
    borderTopWidth: 1,
    borderTopColor: C.borderBrassOnWine,
    paddingVertical: 6,
    paddingHorizontal: 6,
    gap: 4,
  },
  tabBtn: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: 'transparent',
    gap: 3,
  },
  tabBtnActive: {
    backgroundColor: C.bgRailHover,
    borderColor: C.borderBrassOnWine,
  },
  tabText: { color: C.textOnWineMuted, fontSize: 11, fontWeight: '500' },
  tabTextActive: { color: C.accentBrassLight, fontWeight: '700' },
});
