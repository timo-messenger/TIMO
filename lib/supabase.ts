import { createClient } from "@supabase/supabase-js";

const supabaseUrl ="https://enkypqakrwygpmkcngoz.supabase.co"
const supabaseKey ="sb_publishable_kL6x1kkdTBqGdxjD4xxtWA_znD2LqxQ"

export const supabase = createClient(supabaseUrl, supabaseKey);
