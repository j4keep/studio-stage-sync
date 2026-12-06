import { supabase } from "@/integrations/supabase/client";
import { parsePostCaption } from "@/lib/post-editor";
import { listBlockedPeerIds } from "@/lib/blocks";

/** Classify a post row into the "reel" (short/fast) column or "post" (long) column. */
export function isReelItem(item: any): boolean {
  if (!item) return false;
  if (item.itemType && item.itemType !== "post") return false;
  const meta = parsePostCaption(item.caption).meta;
  if (meta?.isReel === true) return true;
  if (meta?.isReel === false) return false;
  // Backwards-compat fallback: images → Reels, videos → Posts.
  return item.media_type === "image";
}

export type FeedItem =
  | {
      itemType: "post";
      id: string;
      user_id: string;
      caption: string | null;
      media_url: string | null;
      media_type: string;
      likes_count: number;
      comments_count: number;
      created_at: string;
      updated_at: string;
      profile: {
        display_name: string;
        avatar_url: string | null;
      };
      isLiked: boolean;
    }
  | ({ itemType: "battle" } & Record<string, any>);

interface FetchFeedItemsOptions {
  currentUserId?: string;
  userId?: string;
  saved?: boolean;
  postId?: string;
}

export const fetchFeedItems = async ({ currentUserId, userId, saved, postId }: FetchFeedItemsOptions): Promise<FeedItem[]> => {
  let q=(supabase as any).from("posts").select("*").order("created_at",{ascending:false});
  if(userId)q=q.eq("user_id",userId);else if(saved){
    if(!currentUserId)return [];
    const {data,error}=await (supabase as any).from("feed_bookmarks").select("post_id").eq("user_id",currentUserId).order("created_at",{ascending:false}).limit(200);
    if(error)throw error;if(!data?.length)return [];
    q=q.in("id",data.map((x:any)=>x.post_id));
  }else q=q.limit(50);
  const {data:postsData,error}=await q;if(error)throw error;
  let posts=postsData||[];
  if(postId&&!saved&&!userId&&!posts.some((p:any)=>p.id===postId)){
    const {data}=await (supabase as any).from("posts").select("*").eq("id",postId).maybeSingle();if(data)posts=[data,...posts];
  }
  const originalIds=[...new Set(posts.map((p:any)=>p.repost_of).filter(Boolean))];
  const originals=new Map<string,any>();
  if(originalIds.length){
    const {data,error}=await (supabase as any).from("posts").select("*").in("id",originalIds);if(error)throw error;
    for(const p of data||[])originals.set(p.id,p);
    posts=posts.flatMap((p:any)=>{if(!p.repost_of)return [p];const src=originals.get(p.repost_of);return src?[{...p,caption:src.caption,media_url:src.media_url,media_type:src.media_type,original_user_id:src.user_id}]:[];});
  }
  const blockedIds =
    currentUserId && !userId ? await listBlockedPeerIds(currentUserId) : new Set<string>();

  const visiblePosts = (blockedIds.size
    ? posts.filter((post: any) => !blockedIds.has(post.user_id) && !blockedIds.has(post.original_user_id))
    : posts
  );

  if (visiblePosts.length === 0) return [];

  const postIds = visiblePosts.map((post: any) => post.id);
  const userIds = [...new Set(visiblePosts.flatMap((post: any) => [post.user_id,post.original_user_id].filter(Boolean)))];

  const [{ data: profiles }, { data: postLikes }] = await Promise.all([
    (supabase as any).from("profiles").select("user_id, display_name, avatar_url").in("user_id", userIds),
    (supabase as any)
      .from("likes")
      .select("content_id, user_id")
      .eq("content_type", "post")
      .in("content_id", postIds),
  ]);

  const profileMap = new Map((profiles || []).map((profile: any) => [profile.user_id, profile]));
  const likeCounts = new Map<string, number>();
  const likedIds = new Set<string>();

  (postLikes || []).forEach((like: any) => {
    likeCounts.set(like.content_id, (likeCounts.get(like.content_id) || 0) + 1);
    if (currentUserId && like.user_id === currentUserId) likedIds.add(like.content_id);
  });

  return visiblePosts
    .map((post: any) => ({
      ...post,
      itemType: "post" as const,
      likes_count: likeCounts.get(post.id) || 0,
      profile: profileMap.get(post.user_id) || { display_name: "Artist", avatar_url: null },
      original_profile: profileMap.get(post.original_user_id),
      isLiked: likedIds.has(post.id),
    }))
    .sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
};
