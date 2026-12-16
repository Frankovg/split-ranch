import { useChat } from '@ai-sdk/react';
import { Stack } from 'expo-router';
import MessageSquarePlus from 'lucide-react-native/icons/message-square-plus';
import SendHorizontal from 'lucide-react-native/icons/send-horizontal';
import Sparkles from 'lucide-react-native/icons/sparkles';
import Square from 'lucide-react-native/icons/square';
import {
  type ComponentRef,
  memo,
  type ReactNode,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeIn, ReduceMotion, ZoomIn, ZoomOut } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { toast } from 'sonner-native';
import { showDialog } from '@/components/AppDialog';
import { OfflineNotice } from '@/components/OfflineNotice';
import { ScreenBackground } from '@/components/ScreenBackground';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { useAppConfig } from '@/features/groups/api';
import { useGroupId } from '@/features/groups/route';
import i18n from '@/i18n';
import { cn } from '@/lib/utils';
import { useAppColorScheme } from '@/theme/ThemeSync';
import { tokenColor } from '@/theme/tokens';
import { ChartPartView } from './ChartPart';
import { assistantErrorKey } from './errors';
import { ExpenseProposalCard, type ProposalState } from './ExpenseProposalCard';
import { MicButton } from './MicButton';
import { type AssistantMessage, dataPartSchemas, replacedProposalIds, textFirst } from './parts';
import { type AssistantLocale, type AssistantSource, createAssistantTransport } from './transport';
import { useVoiceInput } from './useVoiceInput';
import { formatElapsed, type VoiceErrorKey } from './voice';

/** The API refuses longer user messages (docs/07). */
const MAX_MESSAGE_LENGTH = 2000;
const TOOL_NAMES = [
  'search_expenses',
  'get_expense',
  'spending_summary',
  'get_balance',
  'propose_expense',
] as const;
type ToolName = (typeof TOOL_NAMES)[number];
/**
 * At most one re-render per this many ms while an answer streams: each text delta would
 * otherwise re-render the list.
 */
const STREAM_THROTTLE_MS = 50;

function isToolName(name: string): name is ToolName {
  return (TOOL_NAMES as readonly string[]).includes(name);
}

function appLocale(): AssistantLocale {
  return i18n.language.startsWith('en') ? 'en' : 'es';
}

/**
 * The group's assistant (docs/07): a chat that answers questions about the group's
 * expenses with text and charts, and prepares new expenses as cards the user confirms. The
 * conversation lives in this component only: leaving the screen clears it, and nothing is
 * stored on the server either. "New chat" in the header clears it in place.
 */
export function AssistantScreen() {
  const { t } = useTranslation();
  const groupId = useGroupId();
  const [locale] = useState(appLocale);
  // `source` of the last message sent (the retry of an answer reuses it), and whether the
  // text being written came from the mic.
  const lastSource = useRef<AssistantSource>('ai_text');
  const draftFromVoice = useRef(false);
  const [transport] = useState(() => createAssistantTransport(groupId, locale));
  const voiceEnabled = useAppConfig().data?.features.voice ?? false;
  const [cancelArmed, setCancelArmed] = useState(false);
  const [toolStatus, setToolStatus] = useState<ToolName | undefined>();
  const [input, setInput] = useState('');
  // Confirmed or discarded proposals, by proposal id (kept here: the list may unmount cards).
  const [proposals, setProposals] = useState<Record<string, ProposalState>>({});
  const setProposal = useCallback(
    (id: string, state: ProposalState) => setProposals((all) => ({ ...all, [id]: state })),
    [],
  );
  // Distance from the window top to this screen (status bar + header), for the keyboard.
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const rootRef = useRef<ComponentRef<typeof View>>(null);
  const listRef = useRef<FlatList<AssistantMessage>>(null);

  const { messages, setMessages, sendMessage, status, error, stop, regenerate, clearError } =
    useChat<AssistantMessage>({
      transport,
      dataPartSchemas,
      throttle: STREAM_THROTTLE_MS,
      onData: (part) => {
        if (part.type === 'data-tool-status' && isToolName(part.data.name)) {
          setToolStatus(part.data.name);
        }
      },
      onFinish: () => setToolStatus(undefined),
      onError: () => setToolStatus(undefined),
    });

  const onVoiceText = useCallback((spoken: string) => {
    draftFromVoice.current = true;
    setInput((current) => (current.trim() ? `${current.trimEnd()} ${spoken}` : spoken));
  }, []);
  const onVoiceError = useCallback(
    (key: VoiceErrorKey) => toast.error(t(`assistant.voice.errors.${key}`)),
    [t],
  );
  const voice = useVoiceInput({ groupId, locale, onText: onVoiceText, onError: onVoiceError });

  // Proposals a later one corrects. Keyed by its contents so the memoized messages only
  // re-render when it changes, not on every streamed delta.
  const replacedKey = [...replacedProposalIds(messages)].sort().join(',');
  const replaced = useMemo(() => new Set(replacedKey ? replacedKey.split(',') : []), [replacedKey]);

  const busy = status === 'submitted' || status === 'streaming';
  const last = messages.at(-1);
  // Waiting for words: nothing streamed yet, or a tool is running between two rounds.
  const waiting =
    status === 'submitted' ||
    (status === 'streaming' && (toolStatus !== undefined || last?.role !== 'assistant'));
  const text = input.trim();
  // Rows re-render when the proposals change or an answer starts or ends: the cards of the
  // answer being written wait for its text.
  const listExtraData = useMemo(() => ({ proposals, busy }), [proposals, busy]);

  const send = (value: string) => {
    if (!value || busy) return;
    clearError();
    setToolStatus(undefined);
    lastSource.current = draftFromVoice.current ? 'ai_voice' : 'ai_text';
    draftFromVoice.current = false;
    void sendMessage({ text: value }, { body: { source: lastSource.current } });
    setInput('');
  };

  // Starts over: the server keeps nothing, so clearing the local state is the whole reset.
  // Proposals already saved stay saved as expenses; open ones simply disappear.
  const reset = async () => {
    if (busy) await stop();
    setMessages([]);
    clearError();
    setToolStatus(undefined);
    setProposals({});
    setInput('');
    draftFromVoice.current = false;
    lastSource.current = 'ai_text';
  };

  const confirmReset = () =>
    showDialog({
      icon: MessageSquarePlus,
      title: t('assistant.newChatTitle'),
      description: t('assistant.newChatBody'),
      buttons: [
        { label: t('common.cancel'), style: 'cancel' },
        { label: t('assistant.newChatConfirm'), style: 'destructive', onPress: () => void reset() },
      ],
    });

  const canReset = messages.length > 0 && voice.status !== 'recording';

  return (
    <SafeAreaView edges={['bottom']} className='flex-1 bg-background'>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Button
              variant='ghost'
              size='icon'
              disabled={!canReset}
              onPress={confirmReset}
              accessibilityLabel={t('assistant.newChat')}
            >
              <Icon as={MessageSquarePlus} size={20} />
            </Button>
          ),
        }}
      />
      <ScreenBackground />
      <View
        ref={rootRef}
        className='flex-1'
        onLayout={() =>
          rootRef.current?.measureInWindow((_x, y) => setKeyboardOffset(Math.max(0, y)))
        }
      >
        <KeyboardAvoidingView
          behavior='padding'
          keyboardVerticalOffset={keyboardOffset}
          className='flex-1'
        >
          <FlatList
            ref={listRef}
            data={messages}
            keyExtractor={(m) => m.id}
            contentContainerClassName='grow gap-3 px-4 py-4'
            keyboardShouldPersistTaps='handled'
            // To the real content height: `scrollToEnd` uses the rows' cached sizes, stale
            // when the last row has just grown (an answer's cards appear at its end).
            onContentSizeChange={(_width, height) =>
              listRef.current?.scrollToOffset({ offset: height, animated: true })
            }
            ListHeaderComponent={<OfflineNotice />}
            ListEmptyComponent={<Intro />}
            renderItem={({ item, index }) => (
              <MessageView
                message={item}
                streaming={busy && index === messages.length - 1}
                groupId={groupId}
                proposals={proposals}
                replaced={replaced}
                onProposal={setProposal}
              />
            )}
            extraData={listExtraData}
            ListFooterComponent={
              <View className='gap-3'>
                {waiting ? (
                  <View
                    className='flex-row items-center gap-2 px-1'
                    accessible
                    accessibilityLiveRegion='polite'
                  >
                    <ActivityIndicator size='small' />
                    <Text className='text-sm text-muted-foreground'>
                      {toolStatus ? t(`assistant.tool.${toolStatus}`) : t('assistant.thinking')}
                    </Text>
                  </View>
                ) : null}
                {error && !busy ? (
                  <View
                    className='gap-2 rounded-lg border border-destructive/50 px-3 py-2'
                    accessible
                    accessibilityRole='alert'
                    accessibilityLiveRegion='polite'
                  >
                    <Text className='text-sm'>
                      {t(`assistant.errors.${assistantErrorKey(error)}`)}
                    </Text>
                    <Button
                      variant='outline'
                      size='sm'
                      className='self-start'
                      onPress={() => {
                        clearError();
                        void regenerate({ body: { source: lastSource.current } });
                      }}
                    >
                      <Text>{t('assistant.retry')}</Text>
                    </Button>
                  </View>
                ) : null}
              </View>
            }
          />
          {voice.status === 'recording' ? (
            <View
              className='flex-row items-center gap-2 border-t border-border bg-background px-4 pt-2'
              accessible
              accessibilityLiveRegion='polite'
            >
              <View className='h-2 w-2 rounded-full bg-destructive' />
              <Text className='text-sm tabular-nums'>{formatElapsed(voice.elapsedMs)}</Text>
              <Text className='flex-1 text-sm text-muted-foreground' numberOfLines={1}>
                {cancelArmed
                  ? t('assistant.voice.releaseToCancel')
                  : t('assistant.voice.recordingHint')}
              </Text>
            </View>
          ) : null}
          <View className='flex-row items-end gap-2 border-t border-border bg-background px-3 py-2'>
            <TextInput
              value={input}
              onChangeText={(value) => {
                setInput(value);
                // Cleared and typed again: no longer a spoken message.
                if (!value.trim()) draftFromVoice.current = false;
              }}
              placeholder={t('assistant.placeholder')}
              accessibilityLabel={t('assistant.placeholder')}
              multiline
              maxLength={MAX_MESSAGE_LENGTH}
              className='max-h-32 min-h-11 flex-1 rounded-3xl border border-input px-4 py-2.5 font-sans text-base text-foreground focus:border-primary'
              placeholderClassName='text-muted-foreground'
            />
            {/* One slot that swaps, WhatsApp style: stop while answering, send once there is
                text, the mic otherwise (send, disabled, when voice is off). */}
            <View className='h-11 w-11'>
              {busy ? (
                <Swap key='stop'>
                  <RoundButton
                    icon={Square}
                    label={t('assistant.stop')}
                    onPress={() => void stop()}
                  />
                </Swap>
              ) : text || !voiceEnabled ? (
                <Swap key='send'>
                  <RoundButton
                    icon={SendHorizontal}
                    label={t('assistant.send')}
                    disabled={!text}
                    onPress={() => send(text)}
                  />
                </Swap>
              ) : (
                <Swap key='mic'>
                  <MicButton
                    status={voice.status}
                    onStart={() => void voice.start()}
                    onFinish={() => void voice.finish()}
                    onCancel={() => void voice.cancel()}
                    onCancelArmed={setCancelArmed}
                  />
                </Swap>
              )}
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </SafeAreaView>
  );
}

const SWAP_IN = ZoomIn.duration(160).reduceMotion(ReduceMotion.System);
const SWAP_OUT = ZoomOut.duration(120).reduceMotion(ReduceMotion.System);

/** One state of the composer's button: stacked in the same slot, scaled in and out. */
function Swap({ children }: { children: ReactNode }) {
  return (
    <Animated.View entering={SWAP_IN} exiting={SWAP_OUT} style={StyleSheet.absoluteFill}>
      {children}
    </Animated.View>
  );
}

function RoundButton({
  icon,
  label,
  disabled = false,
  onPress,
}: {
  icon: typeof Square;
  label: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={cn(
        'h-11 w-11 items-center justify-center rounded-full bg-primary active:bg-primary/85',
        disabled && 'opacity-40',
      )}
    >
      <Icon as={icon} size={20} className='text-primary-foreground' />
    </Pressable>
  );
}

/** First screen: the assistant's mark and a short invitation. */
function Intro() {
  const { t } = useTranslation();
  const scheme = useAppColorScheme();
  return (
    <View className='flex-1 items-center justify-center gap-5 px-6 py-8'>
      {/* Same look as the assistant's button on the group home (`SmallFab`), without the shine. */}
      <View className='h-24 w-24 items-center justify-center rounded-full border border-border bg-card shadow-md shadow-black/30'>
        {/* Brand pink-violet (#e453bc, chart-6), passed straight to the icon like `SmallFab`. */}
        <Icon as={Sparkles} size={48} color={tokenColor(scheme, 'chart-6')} />
      </View>
      <View className='items-center gap-1.5'>
        <Text className='text-center text-xl font-semibold'>{t('assistant.introTitle')}</Text>
        <Text className='text-center text-muted-foreground'>{t('assistant.intro')}</Text>
      </View>
    </View>
  );
}

/** Charts and cards fade in once the text of their answer is complete. */
const CARD_IN = FadeIn.duration(200).reduceMotion(ReduceMotion.System);

/** Memoized: while an answer streams only the last message changes. */
const MessageView = memo(function MessageView({
  message,
  streaming,
  groupId,
  proposals,
  replaced,
  onProposal,
}: {
  message: AssistantMessage;
  /** Still being written: its charts and cards wait until the text is done. */
  streaming: boolean;
  groupId: string;
  proposals: Record<string, ProposalState>;
  replaced: ReadonlySet<string>;
  onProposal: (id: string, state: ProposalState) => void;
}) {
  const { t } = useTranslation();
  if (message.role === 'user') {
    const text = message.parts.map((p) => (p.type === 'text' ? p.text : '')).join('');
    return (
      <View
        className='max-w-[85%] self-end rounded-2xl rounded-br-sm bg-primary px-4 py-2.5'
        accessible
        accessibilityLabel={`${t('assistant.you')}: ${text}`}
      >
        <Text className='text-primary-foreground' selectable>
          {text}
        </Text>
      </View>
    );
  }
  if (message.role !== 'assistant') return null;
  // A tool's chart or card streams before the text that talks about it, which is shown
  // above it: showing the card at once would push it down while the text grows.
  const parts = streaming
    ? message.parts.filter((p) => p.type === 'text')
    : textFirst(message.parts);
  return (
    <View className='gap-3 self-stretch'>
      {parts.map((part, i) => {
        if (part.type === 'text') {
          return part.text ? (
            <Text key={i} className='max-w-[95%] leading-6' selectable>
              {part.text}
            </Text>
          ) : null;
        }
        if (part.type === 'data-chart')
          return (
            <Animated.View key={part.id ?? i} entering={CARD_IN}>
              <ChartPartView chart={part.data} />
            </Animated.View>
          );
        if (part.type === 'data-expense-proposal') {
          const id = part.data.id;
          return (
            <Animated.View key={id} entering={CARD_IN}>
              <ExpenseProposalCard
                groupId={groupId}
                proposal={part.data}
                // A saved or dismissed card keeps its state; an open one is withdrawn once
                // a later proposal corrects it.
                state={proposals[id] ?? (replaced.has(id) ? 'replaced' : 'open')}
                onSaved={() => onProposal(id, 'saved')}
                onDismiss={() => onProposal(id, 'dismissed')}
              />
            </Animated.View>
          );
        }
        return null;
      })}
    </View>
  );
});
