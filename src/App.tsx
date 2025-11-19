import { useEffect, useState, useCallback } from 'react';
import { supabase, Profile } from './lib/supabase';
import AuthForm from './components/AuthForm';
import MediaItem from './components/MediaItem';
import MediaUpload from './components/MediaUpload';
import { ToastContainer } from './components/Toast';
import { LogOut } from 'lucide-react';
import { useLikeMedia, useFollowCreator } from './hooks/useMediaInteraction';
import { useToast } from './hooks/useToast';

interface MediaItemData {
  id: string;
  user_id: string;
  title: string;
  creator: string;
  description: string | null;
  thumbnail_url: string;
  like_count: number;
  created_at: string;
}

function App() {
  const [session, setSession] = useState<{ user: { id: string; email: string } } | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [mediaItems, setMediaItems] = useState<MediaItemData[]>([]);
  const [userLikes, setUserLikes] = useState<Set<string>>(new Set());
  const [userFollows, setUserFollows] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  const { toggleLike, isOperating: likeOperating } = useLikeMedia();
  const { toggleFollow, isOperating: followOperating } = useFollowCreator();

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session as { user: { id: string; email: string } } | null);
      setLoading(false);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session as { user: { id: string; email: string } } | null);
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (session) {
      fetchProfile();
      fetchMediaItems();
      fetchUserInteractions();
    }
  }, [session, refreshKey]);

  useEffect(() => {
    const unsubscribe = subscribeToRealTimeUpdates();
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [session]);

  const fetchProfile = async () => {
    if (!session) return;
    const { data } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', session.user.id)
      .single();

    if (data) {
      setProfile(data);
    }
  };

  const fetchMediaItems = async () => {
    const { data, error } = await supabase
      .from('media_items')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching media:', error);
      return;
    }

    setMediaItems(data || []);
  };

  const fetchUserInteractions = async () => {
    if (!session) return;

    const { data: likes, error: likesError } = await supabase
      .from('media_likes')
      .select('media_id')
      .eq('user_id', session.user.id);

    if (!likesError && likes) {
      setUserLikes(new Set(likes.map((l: any) => l.media_id)));
    }

    const { data: follows, error: followsError } = await supabase
      .from('creator_follows')
      .select('creator_name')
      .eq('follower_id', session.user.id);

    if (!followsError && follows) {
      setUserFollows(new Set(follows.map((f: any) => f.creator_name)));
    }
  };

  const subscribeToRealTimeUpdates = () => {
    const mediaChannel = supabase
      .channel('public:media_items')
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'media_items',
        },
        (payload: any) => {
          setMediaItems((prev) =>
            prev.map((item) =>
              item.id === payload.new.id
                ? {
                    ...item,
                    like_count: payload.new.like_count,
                  }
                : item
            )
          );
        }
      )
      .subscribe();

    const likesChannel = supabase
      .channel('public:media_likes')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'media_likes',
        },
        () => {
          if (session) {
            fetchUserInteractions();
          }
        }
      )
      .subscribe();

    return () => {
      mediaChannel.unsubscribe();
      likesChannel.unsubscribe();
    };
  };

  const handleToggleLike = useCallback(
    async (mediaId: string) => {
      if (!session) return;

      const isCurrentlyLiked = userLikes.has(mediaId);
      const previousLikes = userLikes;
      const previousMediaItems = mediaItems;

      setUserLikes((prev) => {
        const next = new Set(prev);
        if (isCurrentlyLiked) {
          next.delete(mediaId);
        } else {
          next.add(mediaId);
        }
        return next;
      });

      setMediaItems((prev) =>
        prev.map((item) =>
          item.id === mediaId
            ? { ...item, like_count: isCurrentlyLiked ? item.like_count - 1 : item.like_count + 1 }
            : item
        )
      );

      const result = await toggleLike(mediaId, isCurrentlyLiked, session.user.id);

      if (!result.success) {
        setUserLikes(previousLikes);
        setMediaItems(previousMediaItems);
      }
    },
    [session, userLikes, mediaItems, toggleLike]
  );

  const handleToggleFollow = useCallback(
    async (creatorName: string) => {
      if (!session) return;

      const isCurrentlyFollowing = userFollows.has(creatorName);
      const previousFollows = userFollows;

      setUserFollows((prev) => {
        const next = new Set(prev);
        if (isCurrentlyFollowing) {
          next.delete(creatorName);
        } else {
          next.add(creatorName);
        }
        return next;
      });

      const result = await toggleFollow(
        creatorName,
        isCurrentlyFollowing,
        session.user.id
      );

      if (!result.success) {
        setUserFollows(previousFollows);
      }
    },
    [session, userFollows, toggleFollow]
  );

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    setProfile(null);
    setMediaItems([]);
    setUserLikes(new Set());
    setUserFollows(new Set());
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-slate-100 flex items-center justify-center">
        <div className="text-xl font-medium text-slate-700">Loading...</div>
      </div>
    );
  }

  if (!session) {
    return <AuthForm onSuccess={() => {}} />;
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-slate-100">
      <header className="bg-white shadow-sm border-b sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 py-4 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-slate-800">Creator Feed</h1>
            <p className="text-sm text-slate-500">
              {profile ? `Welcome, ${profile.name}` : 'Loading...'}
            </p>
          </div>
          <button
            onClick={handleSignOut}
            className="flex items-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-medium transition"
          >
            <LogOut className="w-5 h-5" />
            Sign Out
          </button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-8">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {mediaItems.length > 0 ? (
            mediaItems.map((media) => (
              <MediaItem
                key={media.id}
                id={media.id}
                title={media.title}
                creator={media.creator}
                description={media.description}
                thumbnailUrl={media.thumbnail_url}
                likeCount={Math.max(0, media.like_count)}
                isLiked={userLikes.has(media.id)}
                isFollowing={userFollows.has(media.creator)}
                currentUserId={session.user.id}
                creatorId={media.user_id}
                isLikeOperating={likeOperating.has(media.id)}
                isFollowOperating={followOperating.has(`${session.user.id}-${media.creator}`)}
                onToggleLike={() => handleToggleLike(media.id)}
                onToggleFollow={() => handleToggleFollow(media.creator)}
              />
            ))
          ) : (
            <div className="col-span-full text-center py-12">
              <p className="text-slate-600 text-lg">
                No content yet. Be the first to post!
              </p>
            </div>
          )}
        </div>
      </main>

      {session && profile && (
        <MediaUpload
          userId={session.user.id}
          userName={profile.name}
          onSuccess={() => setRefreshKey((k) => k + 1)}
        />
      )}
    </div>
  );
}

export default App;
