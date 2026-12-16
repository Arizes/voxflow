import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Badge, Button, Card, Empty, Field, IconButton, Muted, Screen, s as ui } from '../components/ui';
import { useStore } from '../lib/store';
import type { Snippet } from '../lib/types';
import { C, mono } from '../theme';

export default function SnippetsScreen() {
  const { data, session, saveSnippet, deleteSnippet } = useStore();
  const [editing, setEditing] = useState<Snippet | null>(null);
  const [trigger, setTrigger] = useState('');
  const [expansion, setExpansion] = useState('');
  const items = data.snippets.filter((x) => !x.deleted).sort((a, b) => a.trigger.localeCompare(b.trigger));

  const reset = () => {
    setEditing(null);
    setTrigger('');
    setExpansion('');
  };
  const submit = () => {
    if (!trigger.trim() || !expansion) return;
    saveSnippet({ id: editing?.id, trigger, expansion });
    reset();
  };

  return (
    <Screen title="Snippets" subtitle="Say a trigger, get the full text." right={session ? <Badge>Google Synced</Badge> : null}>
      <Card>
        <Field label={editing ? 'Edit trigger' : 'Voice trigger'} placeholder="e.g. my calendar link" value={trigger} onChangeText={setTrigger} />
        <Field label="Expands to" placeholder="https://cal.com/you/30min" value={expansion} onChangeText={setExpansion} multiline autoCapitalize="sentences" />
        <View style={[ui.row, { gap: 8 }]}>
          <Button kind="primary" icon={editing ? 'checkmark' : 'add'} label={editing ? 'Save' : 'Add snippet'} onPress={submit} disabled={!trigger.trim() || !expansion} style={{ flex: 1 }} />
          {editing ? <Button kind="ghost" label="Cancel" onPress={reset} /> : null}
        </View>
      </Card>

      {items.length === 0 ? (
        <Empty icon="flash-outline" title="No snippets yet" body="Longest trigger wins, so 'my address' and 'my work address' can live side by side." />
      ) : (
        items.map((x) => (
          <Card key={x.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 }}>
            <Pressable
              style={{ flex: 1, gap: 6 }}
              onPress={() => {
                setEditing(x);
                setTrigger(x.trigger);
                setExpansion(x.expansion);
              }}
            >
              <View style={{ alignSelf: 'flex-start', backgroundColor: C.forest, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 }}>
                <Text style={{ color: C.mint, fontSize: 13, fontWeight: '600' }}>“{x.trigger}”</Text>
              </View>
              <Muted style={{ fontSize: 13, fontFamily: x.expansion.includes('://') ? mono : undefined }} >
                {x.expansion.length > 140 ? x.expansion.slice(0, 140) + '…' : x.expansion}
              </Muted>
            </Pressable>
            <IconButton icon="trash-outline" label={`Delete ${x.trigger}`} onPress={() => deleteSnippet(x.id)} />
          </Card>
        ))
      )}
    </Screen>
  );
}
