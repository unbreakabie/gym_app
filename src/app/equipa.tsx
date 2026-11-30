import React, { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useStore } from '../store';
import { C } from '../theme';
import { Avatar, Body, Btn, Card, Chip, Empty, Field, ListRow, Pill, Row, Screen, SectionTitle, Small, Strong } from '../ui';

// Owner only: the club's PTs and the weekly schedule.
export default function Equipa() {
  const { s, live, addTrainer, setTrainerActive, generateSchedule } = useStore();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('+351 ');
  const [owner, setOwner] = useState(false);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/pt/hoje'));
  if (!s.session?.isOwner) return <Screen title="Equipa" onBack={back}><Empty icon="lock-closed-outline" text="Só um admin pode gerir a equipa." /></Screen>;

  const team = s.trainers ?? [];
  const count = (id: string) => s.clients.filter(c => c.trainerId === id).length;
  const valid = name.trim().length > 1 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const add = () => {
    addTrainer({ name: name.trim(), email: email.trim(), phone: phone.trim() === '+351' ? '' : phone.trim(), isOwner: owner });
    setName(''); setEmail(''); setPhone('+351 '); setOwner(false);
  };

  return (
    <Screen title="Equipa" eyebrow="Admin" onBack={back} bottomPad={40}>
      <Card style={{ paddingVertical: 4 }}>
        {team.map((t, i) => (
          <ListRow key={t.id} first={i === 0} title={t.name}
            sub={`${t.email}${t.isOwner ? ' · admin' : ''} · ${count(t.id)} ${count(t.id) === 1 ? 'cliente' : 'clientes'}`}
            icon={<Avatar name={t.name} size={40} dark={false} />}
            right={t.id === s.session?.staffId ? <Pill text="Tu" tone="gold" />
              : <View style={{ alignItems: 'flex-end', gap: 4 }}>
                {!t.active ? <Pill text="Sem acesso" tone="bad" /> : !t.signedUp ? <Pill text="Ainda não entrou" tone="neutral" /> : null}
                <Btn title={t.active ? 'Desativar' : 'Reativar'} small variant="ghost" onPress={() => setTrainerActive(t.id, !t.active)} />
              </View>} />
        ))}
      </Card>

      <SectionTitle title="Adicionar PT" />
      <Card style={{ gap: 12 }}>
        <Field label="Nome" value={name} onChangeText={setName} autoCapitalize="words" placeholder="Nome do PT" />
        <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} placeholder="É com este email que entra na app" />
        <Field label="Telemóvel" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
        <Row><Chip label="Admin (vê todos os clientes e PTs)" active={owner} onPress={() => setOwner(o => !o)} /></Row>
        <Btn title="Adicionar à equipa" disabled={!valid} onPress={add} />
        <Small>O PT entra com este email e um código. Vê só os clientes dele. Um admin vê todos os clientes e todos os PTs.</Small>
      </Card>

      <SectionTitle title="Horário" />
      <Card style={{ gap: 10 }}>
        <Strong>Criar as aulas das próximas 4 semanas</Strong>
        <Body style={{ color: C.secondary, fontSize: 14 }}>{live
          ? 'Usa a semana habitual guardada no Supabase (tabela schedule_template). As aulas que já existem não são duplicadas.'
          : 'Na demonstração, preenche o horário com a semana habitual.'}</Body>
        <Btn title="Gerar horário" variant="outline" onPress={() => generateSchedule(4)} />
      </Card>
    </Screen>
  );
}
