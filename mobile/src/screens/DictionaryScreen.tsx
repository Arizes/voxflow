import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Badge, Button, Card, Empty, Field, IconButton, Muted, Screen, s as ui } from '../components/ui';
import { useStore } from '../lib/store';
import type { DictEntry } from '../lib/types';
import { C } from '../theme';

const splitAliases = (s: string) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

export default function DictionaryScreen() {
  const { data, session, saveWord, deleteWord } = useStore();
  const [editing, setEditing] = useState<DictEntry | null>(null);
  const [word, setWord] = useState('');
  const [aliases, setAliases] = useState('');
  const [query, setQuery] = useState('');
  const words = data.dictionary
    .filter((d) => !d.deleted)
    .filter((d) => !query || (d.word + ' ' + d.misheard_as.join(' ')).toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => a.word.localeCompare(b.word));

  const reset = () => {
    setEditing(null);
    setWord('');
    setAliases('');
  };
  const submit = () => {
    if (!word.trim()) return;
    saveWord({ id: editing?.id, word, misheard_as: splitAliases(aliases) });
    reset();
  };

  return (
    <Screen title="Dictionary" subtitle="Names, jargon and how they get misheard." right={session ? <Badge>Google Synced</Badge> : null}>
      <Card>
        <Field label={editing ? 'Edit word' : 'Add a word'} placeholder="e.g. Supabase" value={word} onChangeText={setWord} autoCapitalize="sentences" />
        <Field label="Misheard as (comma separated)" placeholder="e.g. super base, soup a base" value={aliases} onChangeText={setAliases} hint="VoxFlow biases transcription toward the word and replaces these aliases." />
        <View style={[ui.row, { gap: 8 }]}>
          <Button kind="primary" icon={editing ? 'checkmark' : 'add'} label={editing ? 'Save' : 'Add word'} onPress={submit} disabled={!word.trim()} style={{ flex: 1 }} />
          {editing ? <Button kind="ghost" label="Cancel" onPress={reset} /> : null}
        </View>
      </Card>

      {data.dictionary.some((d) => !d.deleted) ? <Field placeholder="Search words" value={query} onChangeText={setQuery} /> : null}

      {words.length === 0 && !query ? (
        <Empty icon="book-outline" title="Teach VoxFlow your words" body="Add product names, people and acronyms so they're spelled right every time." />
      ) : (
        words.map((d) => (
          <Card key={d.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 }}>
            <Pressable
              style={{ flex: 1, gap: 4 }}
              onPress={() => {
                setEditing(d);
                setWord(d.word);
                setAliases(d.misheard_as.join(', '));
              }}
            >
              <View style={[ui.row, { gap: 8 }]}>
                <Text style={{ color: C.text, fontSize: 16, fontWeight: '600' }}>{d.word}</Text>
                {d.auto_learned ? <Ionicons name="sparkles" size={13} color={C.mint} /> : null}
              </View>
              {d.misheard_as.length ? <Muted style={{ fontSize: 13 }}>Misheard as: {d.misheard_as.join(', ')}</Muted> : null}
            </Pressable>
            <IconButton icon="trash-outline" label={`Delete ${d.word}`} onPress={() => deleteWord(d.id)} />
          </Card>
        ))
      )}
    </Screen>
  );
}
