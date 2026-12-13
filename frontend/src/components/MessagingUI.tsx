import React, { useState, useEffect, useRef, useCallback } from 'react';
import { supabase } from '../utils/supabase';
import { API_URL } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { toast } from 'react-toastify';
import { formatDistanceToNow, isToday, isYesterday, format } from 'date-fns';
import { useLocation } from 'react-router-dom';

interface Message {
    id: string;
    sender_id: string;
    receiver_id: string;
    content: string;
    created_at: string;
    status: 'sent' | 'delivered' | 'read';
    product_id: string;
    sender_name: string;
    receiver_name: string;
}

interface Conversation {
    peer_id: string;
    peer_name: string;
    product_id: string;
    product_name: string;
    last_message: string;
    last_message_time: string;
    unread_count: number;
}

const MessagingUI: React.FC = () => {
    const { user, loading: authLoading } = useAuth();
    const location = useLocation();
    const [conversations, setConversations] = useState<Conversation[]>([]);
    const [selectedConversation, setSelectedConversation] = useState<Conversation | null>(null);
    const [messages, setMessages] = useState<Message[]>([]);
    const [newMessage, setNewMessage] = useState('');
    const [loading, setLoading] = useState(true);
    const [isPeerTyping, setIsPeerTyping] = useState(false);
    const [sendError, setSendError] = useState<string | null>(null);
    const chatEndRef = useRef<HTMLDivElement>(null);

    const getInitials = (name: string) => {
        if (!name || name === 'Unknown') return '?';
        const nameParts = name.trim().split(' ');
        return nameParts.length > 1
            ? `${nameParts[0][0]}${nameParts[nameParts.length - 1][0]}`
            : nameParts[0][0];
    };

    const formatMessageGroupDate = (date: Date) => {
        if (isToday(date)) return 'Today';
        if (isYesterday(date)) return 'Yesterday';
        return format(date, 'MMMM d, yyyy');
    };

    const markMessagesAsRead = useCallback(async (senderId: string, productId: string) => {
        const token = await supabase.auth.getSession().then(({ data }) => data.session?.access_token);
        if (!token) return;

        try {
            const response = await fetch(`${API_URL}/api/messages/mark-read`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({ sender_id: senderId, product_id: productId }),
            });
            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.error || 'Failed to mark messages as read');
            }
        } catch (error) {
            console.error('Mark as read error:', error);
        }
    }, []);

    const fetchMessages = useCallback(async (peerId: string, productId: string) => {
        if (!user) return;

        const token = await supabase.auth.getSession().then(({ data }) => data.session?.access_token);
        if (!token) {
            toast.error('No valid authentication token found. Please log in again.');
            return;
        }

        try {
            const response = await fetch(
                `${API_URL}/api/messages?receiver_id=${peerId}&product_id=${productId}`,
                {
                    headers: { Authorization: `Bearer ${token}` },
                }
            );
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Failed to fetch messages');
            setMessages(data || []);
            await markMessagesAsRead(peerId, productId);
            setConversations((prev) =>
                prev.map((conv) =>
                    conv.peer_id === peerId && conv.product_id === productId
                        ? { ...conv, unread_count: 0 }
                        : conv
                )
            );
        } catch (error) {
            console.error('Fetch messages error:', error);
            toast.error(`Failed to load messages: ${(error as Error).message}`);
        }
    }, [user, markMessagesAsRead]);

    const fetchConversations = useCallback(async () => {
        if (!user?.id) {
            setLoading(false);
            return;
        }

        try {
            // Query both sent and received messages so initiated threads are included too
            const { data: messagesData, error: messagesError } = await supabase
                .from('messages')
                .select(`
                    *,
                    sender:users!sender_id(id, name),
                    receiver:users!receiver_id(id, name),
                    products!product_id(name)
                `)
                .or(`sender_id.eq.${user.id},receiver_id.eq.${user.id}`)
                .order('created_at', { ascending: false });

            if (messagesError) throw messagesError;

            // Ordered newest-first: first occurrence per conversation holds the newest last_message
            const groupedConversations = (messagesData || []).reduce((acc: { [key: string]: Conversation }, message: any) => {
                const isIncoming = message.receiver_id === user.id;
                const peerId = isIncoming ? message.sender_id : message.receiver_id;
                const peerObj = isIncoming ? message.sender : message.receiver;
                const peerName = (Array.isArray(peerObj) ? peerObj[0]?.name : peerObj?.name) || 'Unknown';
                const prodObj = Array.isArray(message.products) ? message.products[0] : message.products;
                const key = `${peerId}_${message.product_id}`;
                const isUnread = isIncoming && ['sent', 'delivered'].includes(message.status);

                if (!acc[key]) {
                    acc[key] = {
                        peer_id: peerId,
                        peer_name: peerName,
                        product_id: message.product_id,
                        product_name: prodObj?.name || 'Unknown Product',
                        last_message: message.content,
                        last_message_time: message.created_at,
                        unread_count: isUnread ? 1 : 0,
                    };
                } else if (isUnread) {
                    acc[key].unread_count += 1;
                }
                return acc;
            }, {});

            const conversationsArray = Object.values(groupedConversations).sort(
                (a, b) => new Date(b.last_message_time).getTime() - new Date(a.last_message_time).getTime()
            );
            setConversations(conversationsArray);

            const { buyerId, productId } = (location.state as { buyerId?: string; productId?: string }) || {};
            if (buyerId && productId) {
                const conversation = conversationsArray.find(
                    (conv) => conv.peer_id === buyerId && conv.product_id === productId
                );
                if (conversation) {
                    setSelectedConversation(conversation);
                    fetchMessages(conversation.peer_id, conversation.product_id);
                }
            }
        } catch (error) {
            console.error('Fetch conversations error:', error);
            toast.error('Failed to load conversations');
        } finally {
            setLoading(false);
        }
    }, [user, location.state, fetchMessages]);

    const handleSend = async () => {
        if (!user?.id || !newMessage.trim() || !selectedConversation) {
            toast.error('Please select a conversation and type a message.');
            return;
        }

        const token = await supabase.auth.getSession().then(({ data }) => data.session?.access_token);
        if (!token) {
            toast.error('No valid authentication token found. Please log in again.');
            return;
        }

        try {
            const response = await fetch(`${API_URL}/api/messages`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({
                    receiver_id: selectedConversation.peer_id,
                    content: newMessage,
                    status: 'sent',
                    product_id: selectedConversation.product_id,
                }),
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Failed to send message');

            setMessages((prev) => [...prev, {
                ...data,
                sender_name: user.name || 'Unknown',
                receiver_name: selectedConversation.peer_name || 'Unknown',
                product_id: selectedConversation.product_id,
            }]);
            const sentContent = newMessage;
            setNewMessage('');
            setSendError(null);
            toast.success('Message sent!');
            setConversations((prev) =>
                prev.map((conv) =>
                    conv.peer_id === selectedConversation.peer_id && conv.product_id === selectedConversation.product_id
                        ? { ...conv, last_message: sentContent, last_message_time: new Date().toISOString() }
                        : conv
                ).sort(
                    (a, b) => new Date(b.last_message_time).getTime() - new Date(a.last_message_time).getTime()
                )
            );
        } catch (error) {
            console.error('Send message error:', error);
            setSendError((error as Error).message);
            toast.error(`Failed to send message: ${(error as Error).message}`);
        }
    };

    const handleRetrySend = () => {
        setSendError(null);
        handleSend();
    };

    useEffect(() => {
        if (authLoading) return;
        fetchConversations();
    }, [authLoading, fetchConversations]);

    useEffect(() => {
        if (!user?.id) return;

        const messageChannel = supabase
            .channel('messages_all_conversations')
            .on('postgres_changes', {
                event: 'INSERT',
                schema: 'public',
                table: 'messages',
                filter: `receiver_id=eq.${user.id}`,
            }, (payload) => {
                const incoming: Message = {
                    id: payload.new.id || '',
                    sender_id: payload.new.sender_id || '',
                    receiver_id: payload.new.receiver_id || '',
                    content: payload.new.content || '',
                    sender_name: '',
                    receiver_name: user.name || 'Unknown',
                    created_at: payload.new.created_at || '',
                    status: payload.new.status || 'sent',
                    product_id: payload.new.product_id || '',
                };
                setConversations((prev) => {
                    const existingConv = prev.find(
                        (conv) => conv.peer_id === incoming.sender_id && conv.product_id === incoming.product_id
                    );
                    if (existingConv) {
                        return prev
                            .map((conv) =>
                                conv.peer_id === incoming.sender_id && conv.product_id === incoming.product_id
                                    ? {
                                        ...conv,
                                        last_message: incoming.content,
                                        last_message_time: incoming.created_at,
                                        unread_count: conv.unread_count + (incoming.status === 'sent' || incoming.status === 'delivered' ? 1 : 0),
                                    }
                                    : conv
                            )
                            .sort(
                                (a, b) => new Date(b.last_message_time).getTime() - new Date(a.last_message_time).getTime()
                            );
                    }
                    fetchConversations();
                    return prev;
                });

                if (
                    selectedConversation &&
                    selectedConversation.peer_id === incoming.sender_id &&
                    selectedConversation.product_id === incoming.product_id
                ) {
                    setMessages((prev) => [
                        ...prev,
                        { ...incoming, sender_name: selectedConversation.peer_name },
                    ]);
                }
            })
            .on('postgres_changes', {
                event: 'UPDATE',
                schema: 'public',
                table: 'messages',
                filter: `receiver_id=eq.${user.id}`,
            }, () => {
                fetchConversations();
            })
            .subscribe();

        return () => {
            supabase.removeChannel(messageChannel);
        };
    }, [user, selectedConversation, fetchConversations]);

    useEffect(() => {
        if (!user?.id || !selectedConversation) return;

        const typingChannel = supabase.channel(`typing:${user.id}:${selectedConversation.peer_id}:${selectedConversation.product_id}`);
        typingChannel
            .on('broadcast', { event: 'typing' }, (payload) => {
                const data = payload.payload || payload;
                if (data.sender_id === selectedConversation.peer_id && data.product_id === selectedConversation.product_id) {
                    setIsPeerTyping(true);
                    setTimeout(() => setIsPeerTyping(false), 3000);
                }
            })
            .subscribe();

        return () => {
            supabase.removeChannel(typingChannel);
        };
    }, [user, selectedConversation]);

    useEffect(() => {
        chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages]);

    const handleSelectConversation = (conversation: Conversation) => {
        setSelectedConversation(conversation);
        fetchMessages(conversation.peer_id, conversation.product_id);
    };

    if (authLoading || loading) return <div className="text-center text-gray-600 py-8">Loading conversations...</div>;
    if (!user) return <div className="text-center text-gray-600 py-8">Please log in to view messages.</div>;

    return (
        <div className="border rounded-lg p-4 shadow-lg bg-white h-[600px] flex">
            <div className="w-1/3 border-r overflow-y-auto">
                <h3 className="text-xl font-semibold text-[#795548] mb-4">Conversations</h3>
                {conversations.length === 0 ? (
                    <p className="text-gray-500">No conversations yet.</p>
                ) : (
                    <ul>
                        {conversations.map((conversation) => (
                            <li
                                key={`${conversation.peer_id}_${conversation.product_id}`}
                                onClick={() => handleSelectConversation(conversation)}
                                className={`relative p-3 mb-2 rounded-lg cursor-pointer hover:bg-gray-100 flex justify-between items-center ${
                                    selectedConversation?.peer_id === conversation.peer_id &&
                                    selectedConversation?.product_id === conversation.product_id
                                        ? 'bg-gray-200'
                                        : ''
                                }`}
                            >
                                <div>
                                    <p className="font-semibold">{conversation.peer_name}</p>
                                    <p className="text-sm text-gray-600">{conversation.product_name}</p>
                                    <p className="text-sm text-gray-500 truncate">{conversation.last_message}</p>
                                </div>
                                {conversation.unread_count > 0 && (
                                    <span className="bg-red-500 text-white text-xs rounded-full h-5 w-5 flex items-center justify-center">
                                        {conversation.unread_count}
                                    </span>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
            </div>
            <div className="w-2/3 flex flex-col">
                {selectedConversation ? (
                    <>
                        <h3 className="text-xl font-semibold text-[#795548] mb-4 px-4">
                            Chat with {selectedConversation.peer_name} - {selectedConversation.product_name}
                        </h3>
                        <div className="flex-1 overflow-y-auto mb-4 p-4 bg-gray-100 rounded">
                            {messages.length === 0 ? (
                                <p className="text-gray-500 text-center">No messages yet.</p>
                            ) : (
                                messages.map((message, index) => {
                                    const messageDate = new Date(message.created_at);
                                    const prevMessageDate = index > 0 ? new Date(messages[index - 1].created_at) : null;
                                    const showDateHeader =
                                        index === 0 ||
                                        (prevMessageDate && !isSameDay(messageDate, prevMessageDate));

                                    return (
                                        <React.Fragment key={message.id}>
                                            {showDateHeader && (
                                                <div className="text-center my-4">
                                                    <span className="bg-gray-200 text-gray-700 text-xs px-3 py-1 rounded-full">
                                                        {formatMessageGroupDate(messageDate)}
                                                    </span>
                                                </div>
                                            )}
                                            <div className={`mb-3 flex ${message.sender_id === user.id ? 'justify-end' : 'justify-start'}`}>
                                                {message.sender_id !== user.id && (
                                                    <div className="w-8 h-8 bg-gray-300 text-gray-700 rounded-full flex items-center justify-center mr-2">
                                                        {getInitials(message.sender_name)}
                                                    </div>
                                                )}
                                                <div className="flex flex-col">
                                                    <p className="text-xs text-gray-500 mb-1">
                                                        {message.sender_id === user.id ? 'You' : message.sender_name} • {formatDistanceToNow(messageDate, { addSuffix: true })}
                                                        {message.sender_id === user.id && (
                                                            <span className="ml-2 text-xs">
                                                                {message.status === 'sent' && '✓ Sent'}
                                                                {message.status === 'delivered' && '✓✓ Delivered'}
                                                                {message.status === 'read' && '✓✓ Read'}
                                                            </span>
                                                        )}
                                                    </p>
                                                    <div className={`inline-block p-3 rounded-lg max-w-xs ${message.sender_id === user.id ? 'bg-[#2E7D32] text-white rounded-br-none' : 'bg-[#FF9800] text-white rounded-bl-none'}`}>
                                                        {message.content}
                                                    </div>
                                                </div>
                                                {message.sender_id === user.id && (
                                                    <div className="w-8 h-8 bg-[#2E7D32] text-white rounded-full flex items-center justify-center ml-2">
                                                        {getInitials(user.name || 'Unknown')}
                                                    </div>
                                                )}
                                            </div>
                                        </React.Fragment>
                                    );
                                })
                            )}
                            {isPeerTyping && (
                                <div className="text-left text-gray-500 text-sm mt-2">
                                    {selectedConversation.peer_name} is typing...
                                </div>
                            )}
                            <div ref={chatEndRef} />
                        </div>
                        <div className="flex gap-2 px-4">
                            <input
                                type="text"
                                value={newMessage}
                                onChange={(e) => setNewMessage(e.target.value)}
                                placeholder="Type a message..."
                                className="w-full p-2 border rounded focus:outline-none focus:ring-2 focus:ring-[#2E7D32]"
                            />
                            <button
                                onClick={handleSend}
                                className="bg-[#FF9800] text-white px-4 py-2 rounded hover:bg-[#e68a00] transition disabled:bg-gray-300"
                                disabled={!newMessage.trim()}
                            >
                                Send
                            </button>
                        </div>
                        {sendError && (
                            <div className="mt-2 text-red-600 flex items-center px-4">
                                <span>Failed to send: {sendError}</span>
                                <button onClick={handleRetrySend} className="ml-2 text-[#2E7D32] underline">Retry</button>
                            </div>
                        )}
                    </>
                ) : (
                    <div className="flex-1 flex items-center justify-center">
                        <p className="text-gray-500">Select a conversation to start chatting.</p>
                    </div>
                )}
            </div>
        </div>
    );
};

const isSameDay = (date1: Date, date2: Date) => {
    return date1.getFullYear() === date2.getFullYear() &&
        date1.getMonth() === date2.getMonth() &&
        date1.getDate() === date2.getDate();
};

export default MessagingUI;
