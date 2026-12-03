-- 092 · Marketing: o formato "Artigo / blog" passa a dois formatos, "Artigo" e "Blog".
-- Os conteúdos que tinham "Artigo / blog" ficam com os dois (sem repetir).
-- Pode correr mais de uma vez: na segunda já não há nada para mudar.
update public.marketing_conteudos c
set formato = (
  select coalesce(array_agg(distinct x order by x), '{}')
  from unnest(array_remove(c.formato, 'Artigo / blog') || array['Artigo', 'Blog']) as x
)
where 'Artigo / blog' = any (c.formato);
