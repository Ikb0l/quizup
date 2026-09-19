-- Match the exact immutable publication/creation ordering used by the cursors.
-- Ordinary public feeds and the owner's unpublished feed share this expression.
CREATE INDEX community_post_order ON community_content((COALESCE(published_at,created_at)) DESC,id DESC) WHERE kind='post';
CREATE INDEX community_topic_post_order ON community_content(topic_id,(COALESCE(published_at,created_at)) DESC,id DESC) WHERE kind='post';
CREATE INDEX community_author_post_order ON community_content(author_id,(COALESCE(published_at,created_at)) DESC,id DESC) WHERE kind='post';
CREATE INDEX community_revision_current ON community_revisions(content_id,revision DESC);
