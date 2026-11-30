import React, { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStore } from '../store';
import { BRAND, C, F } from '../theme';
import { Avatar, Body, Btn, Card, Field, Icon, Small, Strong } from '../ui';
import { planOf } from '../data';

// Sign-in. With a Supabase project: email + 6-digit code. The demo stays one tap away.
export default function Entrar() {
  const { s, login, live, hasBackend, auth, sendCode, verifyCode, startDemo, logout } = useStore();
  const inset = useSafeAreaInsets();
  const [pick, setPick] = useState<false | 'client' | 'trainer'>(false);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  const ask = async () => {
    setBusy(true); setErr(null);
    const e = await sendCode(email);
    setBusy(false);
    if (e) setErr(e); else { setStep('code'); setCode(''); }
  };
  const check = async () => {
    setBusy(true); setErr(null);
    const e = await verifyCode(email, code);
    setBusy(false);
    if (e) setErr(e); else router.replace('/');
  };

  const go = (role: 'client' | 'trainer', id?: string) => {
    login(role, id);
    router.replace(role === 'trainer' ? '/pt/hoje' : '/cliente/hoje');
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ flexGrow: 1, paddingTop: inset.top + 28, paddingHorizontal: 20, paddingBottom: inset.bottom + 28, gap: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: C.ink, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontFamily: F.display, fontSize: 18, color: C.gold }}>P</Text>
        </View>
        <View>
          <Text style={{ fontFamily: F.display, fontSize: 18, letterSpacing: 2, color: C.ink }}>{BRAND.short}</Text>
          <Small>Wellness Club · {BRAND.city}</Small>
        </View>
      </View>

      <View style={{ marginTop: 48, gap: 14 }}>
        <Text style={{ fontFamily: F.display, fontSize: 38, lineHeight: 44, color: C.ink }}>Força para a saúde, longevidade e performance.</Text>
        <Body style={{ color: C.secondary, fontSize: 17, lineHeight: 24 }}>As tuas aulas, o plano do teu PT e a tua mensalidade, num só sítio.</Body>
      </View>

      <View style={{ flex: 1, minHeight: 32 }} />

      {live && auth.status === 'noAccess' ? (
        <Card style={{ gap: 12, padding: 20 }}>
          <Strong>Ainda não tens acesso</Strong>
          <Body style={{ color: C.secondary }}>Entraste como {auth.email}, mas este email ainda não está no Pulse. Pede ao teu PT para te adicionar com este email e volta a entrar.</Body>
          <Btn title="Usar outro email" variant="outline" onPress={() => { logout(); setStep('email'); }} />
        </Card>
      ) : live && !pick ? (
        <Card tone="ink" style={{ gap: 12, padding: 20 }}>
          {step === 'email' ? <>
            <Text style={{ fontFamily: F.medium, fontSize: 13, color: C.gold }}>Entrar</Text>
            <Field label="Email" value={email} onChangeText={setEmail} placeholder="o.teu@email.pt" keyboardType="email-address"
              autoCapitalize="none" autoCorrect={false} autoComplete="email" textContentType="emailAddress"
              style={{ backgroundColor: C.surface }} onSubmitEditing={() => emailOk && ask()} />
            <Btn title={busy ? 'A enviar…' : 'Enviar código'} variant="gold" disabled={!emailOk || busy} onPress={ask} />
            <Small style={{ color: C.onInkMuted }}>Enviamos um código para o teu email. Não precisas de palavra-passe.</Small>
          </> : <>
            <Text style={{ fontFamily: F.medium, fontSize: 13, color: C.gold }}>Código enviado para {email.trim().toLowerCase()}</Text>
            <Field label="Código" value={code} onChangeText={x => setCode(x.replace(/\D/g, '').slice(0, 8))} placeholder="000000"
              keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode"
              style={{ backgroundColor: C.surface, letterSpacing: 6, fontSize: 22 }} onSubmitEditing={() => code.length >= 6 && check()} />
            <Btn title={busy ? 'A confirmar…' : 'Entrar'} variant="gold" disabled={code.length < 6 || busy} onPress={check} />
            <Btn title="Mudar de email ou reenviar" variant="outlineLight" onPress={() => { setStep('email'); setErr(null); }} />
          </>}
          {err && <Text style={{ fontFamily: F.medium, fontSize: 14, color: C.gold }}>{err}</Text>}
          <Pressable accessibilityRole="button" onPress={() => { startDemo(); setPick(false); }} style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Small style={{ color: C.onInkMuted, textDecorationLine: 'underline' }}>Ver a versão de demonstração</Small>
          </Pressable>
        </Card>
      ) : !pick ? (
        <Card tone="ink" style={{ gap: 12, padding: 20 }}>
          <Text style={{ fontFamily: F.medium, fontSize: 13, color: C.gold }}>Versão de demonstração</Text>
          <Btn title="Entrar como Cliente" variant="gold" onPress={() => setPick('client')} />
          <Btn title="Entrar como Personal Trainer" variant="outlineLight" onPress={() => setPick('trainer')} />
          <Small style={{ color: C.onInkMuted, textAlign: 'center' }}>{hasBackend ? 'Dados de exemplo, só neste telemóvel. Termina a sessão para voltar à app real.' : BRAND.tagline}</Small>
        </Card>
      ) : pick === 'trainer' ? (
        <Card style={{ gap: 4 }}>
          <Pressable accessibilityRole="button" onPress={() => setPick(false)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 }}>
            <Icon name="chevron-back" size={20} color={C.ink} />
            <Strong style={{ fontSize: 15 }}>Entrar como Admin ou como um PT</Strong>
          </Pressable>
          {(s.trainers ?? []).filter(t => t.active).map(t => {
            const n = s.clients.filter(c => c.trainerId === t.id).length;
            return (
              <Pressable key={t.id} accessibilityRole="button" onPress={() => go('trainer', t.id)}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, borderTopWidth: 1, borderTopColor: C.hairline, opacity: pressed ? 0.7 : 1 })}>
                <Avatar name={t.name} size={40} />
                <View style={{ flex: 1 }}>
                  <Strong style={{ fontSize: 15 }}>{t.name}</Strong>
                  <Small>{t.isOwner ? 'Vê todos os clientes e todos os PTs' : `PT · vê só os seus ${n} clientes`}</Small>
                </View>
                <Icon name="chevron-forward" size={18} color={C.muted} />
              </Pressable>
            );
          })}
        </Card>
      ) : (
        <Card style={{ gap: 4 }}>
          <Pressable accessibilityRole="button" onPress={() => setPick(false)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 }}>
            <Icon name="chevron-back" size={20} color={C.ink} />
            <Strong style={{ fontSize: 15 }}>Escolhe um cliente de demonstração</Strong>
          </Pressable>
          {s.clients.slice(0, 5).map(c => (
            <Pressable key={c.id} accessibilityRole="button" onPress={() => go('client', c.id)}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, borderTopWidth: 1, borderTopColor: C.hairline, opacity: pressed ? 0.7 : 1 })}>
              <Avatar name={c.name} size={40} />
              <View style={{ flex: 1 }}>
                <Strong style={{ fontSize: 15 }}>{c.name}</Strong>
                <Small>{planOf(s, c).name}{c.founder ? ' · Founding Member' : ''}</Small>
              </View>
              <Icon name="chevron-forward" size={18} color={C.muted} />
            </Pressable>
          ))}
        </Card>
      )}
    </ScrollView>
  );
}
