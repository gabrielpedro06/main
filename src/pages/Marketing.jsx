// =====================================================================
// Marketing (/dashboard/marketing) — planeamento de conteúdos por marca.
// Acesso (rota): admin, administrador, gestor, marketing, marketing plus.
// Tabelas: marketing_marcas, marketing_conteudos, marketing_personas,
//          marketing_ciclos (estratégia), marketing_recursos.
// Separadores: Fluxo (quadro kanban por etapa), Calendário, Ideias, Personas,
//   Estratégia, Marca (guia), Recursos, Arquivo. A marca escolhida fica em
//   localStorage ("bizin-mk-marca"); ?conteudo=<id> abre logo uma peça.
// Gravação otimista: o estado local muda primeiro; se o Supabase falhar,
//   recarrega tudo da marca (setRecarregar).
// Documentação: docs/modulos/marketing.md
// =====================================================================
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { supabase } from "../services/supabase";
import { useAuth } from "../context/AuthContext";
import SlidingTabs from "../components/SlidingTabs";
import FancySelect from "../components/FancySelect";
import QuadroDeslizante from "../components/QuadroDeslizante";
import SelectModerno from "../components/SelectModerno";
import ConteudoDrawer from "../components/marketing/ConteudoDrawer";
import { Avatar, AvatarStack, PersonaFace } from "../components/marketing/mkFields";
import CalendarioEditorial from "../components/marketing/CalendarioEditorial";
import Personas from "../components/marketing/Personas";
import ImportarFluxo from "../components/marketing/ImportarFluxo";
import AssistenteIdeias from "../components/marketing/AssistenteIdeias";
import MarcaGuia from "../components/marketing/MarcaGuia";
import Estrategia from "../components/marketing/Estrategia";
import Recursos from "../components/marketing/Recursos";
import { placeholdersDe } from "../components/marketing/recursosModelo";
import { frentesDoCiclo } from "../components/marketing/estrategiaModelo";
import MarcasModal, { MarcaLogo } from "../components/marketing/MarcasModal";
import { I } from "../components/marketing/mkIcons";
import { ETAPAS, ETAPAS_ANTES_AGENDAR, ETAPA_INICIAL, estadoInfo, canalInfo, CANAIS, prioridadeInfo, avaliacaoInfo } from "../constants/marketing";
import { fmtData, diasAte, norm } from "../components/marketing/mkUtils";
import { enviarParaRevisao } from "../components/marketing/mkAprovacao";

// ---------- Ideias: filtro e etiqueta da data da 1.ª publicação ----------
const FILTROS_DATA_IDEIA = [
  { id: "todas", label: "Todas" },
  { id: "sem", label: "Sem data" },
  { id: "semana", label: "Esta semana" },
  { id: "mes", label: "Este mês" },
  { id: "proximo", label: "Próximo mês" },
  { id: "intervalo", label: "Intervalo…" },
];

/** A ideia passa no filtro de data? (data = data_publicacao, a 1.ª publicação) */
function ideiaPassaData(it, filtro, de, ate) {
  if (filtro === "todas") return true;
  const iso = it.data_publicacao;
  if (filtro === "sem") return !iso;
  if (!iso) return false;
  const d = new Date(iso);
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  if (filtro === "semana") {
    const seg = new Date(hoje); seg.setDate(hoje.getDate() - ((hoje.getDay() + 6) % 7));
    const fim = new Date(seg); fim.setDate(seg.getDate() + 7);
    return d >= seg && d < fim;
  }
  if (filtro === "mes") return d.getFullYear() === hoje.getFullYear() && d.getMonth() === hoje.getMonth();
  if (filtro === "proximo") {
    const p = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 1);
    return d.getFullYear() === p.getFullYear() && d.getMonth() === p.getMonth();
  }
  if (filtro === "intervalo") {
    const dia = iso.slice(0, 10);
    return (!de || dia >= de) && (!ate || dia <= ate);
  }
  return true;
}

/** Etiqueta da 1.ª publicação no cartão da ideia */
function etiquetaPublicacao(iso) {
  if (!iso) return null;
  const n = diasAte(iso);
  const quando = n === 0 ? "hoje" : n === 1 ? "amanhã" : n < 0 ? "passou" : n <= 7 ? `em ${n} dias` : "";
  return { txt: fmtData(iso, { hora: false }), quando, tom: n < 0 ? "is-passou" : n <= 2 ? "is-breve" : "" };
}
import "../styles/marketing.css";
import { CronoChip, CampanhaTempo } from "../components/marketing/Cronometro";
import { useCronometroMarketing, formatarMinutos } from "../utils/cronometroMarketing";
import { clicavel } from "../utils/clicavel";

const LS_MARCA = "bizin-mk-marca";
const lerLS = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const gravarLS = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignora */ } };
const lista = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const idsResp = (c) => (Array.isArray(c.responsavel_ids) && c.responsavel_ids.length ? c.responsavel_ids : c.responsavel_id ? [c.responsavel_id] : []);
/** Ordem "no fim" de uma coluna (segundos desde 1970) */
const ordemAgora = () => Date.now() / 1000;

/* =========================================================================
   Cartão do quadro
   ========================================================================= */
/**
 * Cartão de um conteúdo no quadro. Antes de agendar mostra a data de ENTREGA
 * (vermelho se atrasada, laranja a ≤2 dias); depois mostra a 1.ª publicação.
 * Alertas: alterações pedidas, à espera de aprovador, placeholders [..] por preencher.
 */
function Cartao({ it, pessoas = [], aprovadores = [], personasDoItem = [], crono, onAbrir, onDragStart, onDragEnd, arrastando, dropAntes, onDragOverCard, selecionado = false, emSelecao = false, onSelecionar }) {
  const prio = prioridadeInfo(it.prioridade);
  const antesDeAgendar = ETAPAS_ANTES_AGENDAR.includes(it.estado);
  let data = null;
  if (antesDeAgendar && it.data_entrega) {
    const n = diasAte(it.data_entrega);
    data = { txt: `Entrega ${fmtData(it.data_entrega)}`, tom: n < 0 ? "late" : n <= 2 ? "soon" : "" };
  } else if (it.data_publicacao) {
    data = { txt: fmtData(it.data_publicacao), tom: "" };
  }
  return (
    <article
      className={`mk-card ${arrastando ? "is-dragging" : ""} ${dropAntes ? "is-drop-before" : ""} ${selecionado ? "is-selected" : ""} ${emSelecao ? "is-selecting" : ""}`}
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOverCard}
      onClick={onAbrir}
      onKeyDown={(e) => { if (e.key === "Enter") onAbrir(e); }}
      tabIndex={0}
      aria-selected={emSelecao ? selecionado : undefined}
    >
      {onSelecionar && (
        <button
          type="button"
          className="mk-card-sel"
          aria-label={selecionado ? "Tirar da seleção" : "Selecionar para mover vários"}
          title={selecionado ? "Tirar da seleção" : "Selecionar (para arrastar vários de uma vez)"}
          aria-pressed={selecionado}
          onClick={(e) => { e.stopPropagation(); onSelecionar(); }}
        >
          {selecionado && <I.Check size={12} sw={3} />}
        </button>
      )}
      {(lista(it.formato).length > 0 || prio || it.campanha) && (
        <div className="mk-card-top">
          {lista(it.formato)[0] && <span className="mk-fmt">{lista(it.formato)[0]}{lista(it.formato).length > 1 && <em> +{lista(it.formato).length - 1}</em>}</span>}
          <span className="mk-spacer" />
          {prio && <span className="mk-prio" style={{ "--c": prio.cor }} title={`Prioridade ${prio.label}`}><I.Flag size={12} sw={2.5} /> {prio.label}</span>}
        </div>
      )}
      {it.campanha && <span className="mk-camp" title={`Campanha: ${it.campanha}`}><I.Flag size={11} /> {it.campanha}</span>}
      <h4>{it.titulo || <span className="mk-untitled">Sem título</span>}</h4>
      {it.headline && <p className="mk-card-hook">{it.headline}</p>}
      {it.estado === "alteracoes" && it.alteracoes && <span className="mk-card-alert is-red" title={it.alteracoes}><I.Undo size={12} /> {it.alteracoes.length > 70 ? `${it.alteracoes.slice(0, 70)}…` : it.alteracoes}</span>}
      {it.estado === "aprovacao" && (
        (it.aprovadores || []).length
          ? <span className="mk-card-alert" title={aprovadores.map((p) => p.nome).join(", ")}><I.Clock size={12} /> À espera de {aprovadores.map((p) => p.nome?.split(" ")[0]).filter(Boolean).join(", ") || "aprovação"}</span>
          : <span className="mk-card-alert is-red"><I.Alert size={12} /> Sem aprovador: abra e envie</span>
      )}
      {(() => { const ph = placeholdersDe(it); return ph.length > 0 && !["curadoria", "briefing"].includes(it.estado) ? <span className="mk-card-alert is-red" title={ph.join(" ")}><I.Alert size={12} /> Por preencher: {ph.slice(0, 2).join(" ")}{ph.length > 2 ? "…" : ""}</span> : null; })()}
      <div className="mk-card-foot">
        <span className="mk-canais">
          {(it.canais || []).slice(0, 4).map((c) => { const ci = canalInfo(c); return <b key={c} style={{ background: ci.cor }} title={c}>{ci.sigla}</b>; })}
          {(it.canais || []).length > 4 && <em>+{it.canais.length - 4}</em>}
        </span>
        <span className="mk-spacer" />
        {personasDoItem.length > 0 && (
          <span className="mk-pstack" title={personasDoItem.map((p) => `${p.nome_persona} (${p.papel})`).join(", ")}>
            {personasDoItem.slice(0, 3).map((p) => <PersonaFace key={p.id} persona={p} size={20} />)}
          </span>
        )}
        {data && <span className={`mk-date ${data.tom ? `is-${data.tom}` : ""}`}><I.Clock size={12} /> {data.txt}</span>}
        {crono && <CronoChip {...crono} />}
        <AvatarStack pessoas={pessoas} size={24} />
      </div>
    </article>
  );
}

/* =========================================================================
   Página
   ========================================================================= */
export default function Marketing() {
  const { user } = useAuth() || {};
  const [marcas, setMarcas] = useState([]);
  const [perfis, setPerfis] = useState([]);
  const [resumo, setResumo] = useState([]); // [{ marca_id, estado }] para as contagens das outras marcas
  const [marcaId, setMarcaId] = useState(() => lerLS(LS_MARCA));
  const [conteudos, setConteudos] = useState([]);
  const [carregadoPara, setCarregadoPara] = useState(null);
  const [personas, setPersonas] = useState([]);
  const [ciclos, setCiclos] = useState([]);
  const [recursos, setRecursos] = useState([]);
  const [baseOk, setBaseOk] = useState(false);
  const [tab, setTab] = useState("fluxo");
  const [busca, setBusca] = useState("");
  const [fResp, setFResp] = useState("");
  const [fCanal, setFCanal] = useState("");
  const [fCamp, setFCamp] = useState("");
  const [importarFluxo, setImportarFluxo] = useState(false);
  const [iaAberto, setIaAberto] = useState(false);
  const [abertoId, setAbertoId] = useState(null);
  const [gerirMarcas, setGerirMarcas] = useState(false);
  const [toast, setToast] = useState(null);
  const [novaIdeia, setNovaIdeia] = useState("");
  // Ideias: filtro pela data da 1.ª publicação e ordem
  const [ideiaData, setIdeiaData] = useState("todas");
  const [ideiaDe, setIdeiaDe] = useState("");
  const [ideiaAte, setIdeiaAte] = useState("");
  const [ideiaOrdem, setIdeiaOrdem] = useState("recentes");
  const [drag, setDrag] = useState(null); // { id, ids } — ids = todos os cartões a mover
  const [selecao, setSelecao] = useState(() => new Set()); // cartões selecionados (Ctrl/Shift + clique ou o visto)
  // Barra da seleção: confirmação pedida para esta seleção exata (ids juntos); se a seleção mudar, deixa de valer
  const [confirmarApagar, setConfirmarApagar] = useState(null);
  const [dropCol, setDropCol] = useState(null);
  const [dropAntes, setDropAntes] = useState(null);
  const [recarregar, setRecarregar] = useState(0);
  const [abrirSecao, setAbrirSecao] = useState(null);
  // Estado mais recente (para o patch saber a etapa anterior e quem está a mexer)
  const conteudosRef = useRef(conteudos);
  useEffect(() => { conteudosRef.current = conteudos; }, [conteudos]);
  const perfisRef = useRef(perfis);
  useEffect(() => { perfisRef.current = perfis; }, [perfis]);
  const location = useLocation();
  const navigate = useNavigate();
  const toastTimer = useRef(null);
  // Cronómetro das peças (mesmo sistema das tarefas: task_logs)
  const crono = useCronometroMarketing(user?.id);

  const avisar = useCallback((msg, tipo = "ok") => {
    clearTimeout(toastTimer.current);
    setToast({ msg, tipo, key: Date.now() });
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  /* ---------- carregar ---------- */
  useEffect(() => {
    let vivo = true;
    Promise.all([
      supabase.from("marketing_marcas").select("*").order("ordem").order("nome"),
      supabase.from("profiles").select("id, nome, avatar_url").eq("ativo", true).order("nome"),
      supabase.from("marketing_conteudos").select("marca_id, estado"),
    ]).then(([m, p, r]) => {
      if (!vivo) return;
      if (m.error) avisar("Não foi possível carregar as marcas. A migração 052 já foi aplicada?", "error");
      setMarcas(m.data || []);
      setPerfis(p.data || []);
      setResumo(r.data || []);
      setBaseOk(true);
    });
    return () => { vivo = false; };
  }, [avisar]);

  const marcasVisiveis = useMemo(() => marcas.filter((m) => m.ativo), [marcas]);
  const marca = marcasVisiveis.find((m) => m.id === marcaId) || marcasVisiveis[0] || null;
  const marcaAtual = marca?.id || null;

  useEffect(() => {
    if (!marcaAtual) return undefined;
    let vivo = true;
    Promise.all([
      supabase.from("marketing_conteudos").select("*").eq("marca_id", marcaAtual).order("ordem", { ascending: true }),
      supabase.from("marketing_personas").select("*").eq("marca_id", marcaAtual).order("ordem", { ascending: true }),
      supabase.from("marketing_ciclos").select("*").eq("marca_id", marcaAtual).order("inicio", { ascending: false }),
      supabase.from("marketing_recursos").select("*").eq("marca_id", marcaAtual).order("ordem", { ascending: true }),
    ]).then(([c, p, cc, rr]) => {
      if (!vivo) return;
      if (c.error) avisar("Não foi possível carregar os conteúdos.", "error");
      setConteudos(c.data || []);
      setPersonas(p.error ? [] : p.data || []);
      setCiclos(cc.error ? [] : cc.data || []);
      setRecursos(rr.error ? [] : rr.data || []);
      setCarregadoPara(marcaAtual);
    });
    return () => { vivo = false; };
  }, [marcaAtual, recarregar, avisar]);

  /* ---------- abrir uma peça a partir de um link (?conteudo=id), p. ex. das notificações ---------- */
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("conteudo");
    if (!id) return undefined;
    let vivo = true;
    supabase.from("marketing_conteudos").select("id, marca_id").eq("id", id).maybeSingle().then(({ data }) => {
      if (!vivo) return;
      if (data) {
        setMarcaId(data.marca_id);
        gravarLS(LS_MARCA, data.marca_id);
        setTab("fluxo");
        setAbertoId(data.id);
      } else avisar("Esse conteúdo já não existe.", "error");
      navigate(location.pathname, { replace: true });
    });
    return () => { vivo = false; };
  }, [location.search, location.pathname, navigate, avisar]);

  const escolherMarca = (id) => {
    setMarcaId(id);
    gravarLS(LS_MARCA, id);
    setAbertoId(null);
  };

  /* ---------- gravar ---------- */
  /** Grava campos de um conteúdo (otimista). Em erro avisa e recarrega a marca. */
  const patch = useCallback(async (id, campos) => {
    const antes = conteudosRef.current.find((c) => c.id === id) || null;
    setConteudos((prev) => prev.map((c) => (c.id === id ? { ...c, ...campos } : c)));
    const { error } = await supabase.from("marketing_conteudos").update(campos).eq("id", id);
    if (error) {
      avisar(`Não foi possível guardar: ${error.message}`, "error");
      setRecarregar((n) => n + 1);
      return;
    }
    // Entrou em Revisão (quadro, painel ou vários de uma vez): avisa os "marketing plus"
    if (campos.estado === "revisao" && antes && antes.estado !== "revisao") {
      const eu = perfisRef.current.find((p) => p.id === user?.id);
      enviarParaRevisao({ ...antes, ...campos }, { id: user?.id, nome: eu?.nome })
        .then((n) => { if (n) avisar(`Enviado para revisão: ${n === 1 ? "1 pessoa avisada" : `${n} pessoas avisadas`} (marketing plus).`); })
        .catch((e) => avisar(`Ficou em Revisão, mas não foi possível avisar: ${e.message}`, "error"));
    }
  }, [avisar, user?.id]);

  /** Atualiza só o estado local (quando a gravação já foi feita noutro sítio, p. ex. aprovação) */
  const aplicarLocal = useCallback((id, campos) => {
    setConteudos((prev) => prev.map((c) => (c.id === id ? { ...c, ...campos } : c)));
  }, []);

  /**
   * Cria um conteúdo na marca atual (por omissão na etapa inicial, "briefing").
   * Abre logo o painel, exceto quando é uma ideia rápida já com título.
   */
  const criar = useCallback(async (base = {}) => {
    if (!marcaAtual) return;
    const { data, error } = await supabase
      .from("marketing_conteudos")
      .insert({ marca_id: marcaAtual, estado: ETAPA_INICIAL, titulo: "", ordem: ordemAgora(), ...base })
      .select()
      .single();
    if (error) { avisar(`Não foi possível criar: ${error.message}`, "error"); return; }
    setConteudos((prev) => [...prev, data]);
    setResumo((prev) => [...prev, { marca_id: data.marca_id, estado: data.estado }]);
    if (base.estado !== "ideia" || !base.titulo) setAbertoId(data.id);
    return data;
  }, [marcaAtual, avisar]);

  /** Arquiva guardando a etapa anterior em estado_antes_arquivo (para restaurar). */
  const arquivar = useCallback((it) => {
    patch(it.id, { estado: "arquivado", estado_antes_arquivo: it.estado });
    setAbertoId(null);
    avisar("Arquivado.");
  }, [patch, avisar]);

  const restaurar = useCallback((it) => {
    patch(it.id, { estado: it.estado_antes_arquivo || "ideia", estado_antes_arquivo: null });
    avisar("Restaurado.");
  }, [patch, avisar]);

  const eliminar = useCallback(async (it) => {
    setConteudos((prev) => prev.filter((c) => c.id !== it.id));
    setAbertoId(null);
    const { error } = await supabase.from("marketing_conteudos").delete().eq("id", it.id);
    if (error) { avisar(`Não foi possível eliminar: ${error.message}`, "error"); setRecarregar((n) => n + 1); }
    else avisar("Eliminado.");
  }, [avisar]);

  /** Elimina vários conteúdos de uma vez (seleção do Fluxo). */
  const eliminarVarios = useCallback(async (ids) => {
    if (!ids.length) return;
    const apagar = new Set(ids);
    setConteudos((prev) => prev.filter((c) => !apagar.has(c.id)));
    setAbertoId((a) => (apagar.has(a) ? null : a));
    const { error } = await supabase.from("marketing_conteudos").delete().in("id", ids);
    if (error) { avisar(`Não foi possível eliminar: ${error.message}`, "error"); setRecarregar((n) => n + 1); }
    else avisar(ids.length === 1 ? "Eliminado." : `${ids.length} conteúdos eliminados.`);
  }, [avisar]);

  /* ---------- marcas ---------- */
  /** Cria (id = null) ou altera uma marca. Lança erro com mensagem amigável. */
  const salvarMarca = async (id, campos) => {
    const q = id
      ? supabase.from("marketing_marcas").update(campos).eq("id", id).select().single()
      : supabase.from("marketing_marcas").insert({ ordem: marcas.length + 1, ...campos }).select().single();
    const { data, error } = await q;
    if (error) throw new Error(error.code === "23505" ? "Já existe uma marca com esse nome." : error.message);
    setMarcas((prev) => (id ? prev.map((m) => (m.id === id ? data : m)) : [...prev, data]));
    avisar(id ? "Marca guardada." : `Marca ${data.nome} criada.`);
    return data;
  };
  /* ---------- importar do Notion ---------- */
  /**
   * Insere linhas já convertidas (CSV do Notion ou ideias da IA) em blocos de 50.
   * A ordem começa em "agora" para irem para o fim das colunas. Devolve quantas entraram.
   * `substituirIds`: conteúdos antigos a apagar (importação do Notion com "Substituir").
   * Só se apagam DEPOIS de os novos entrarem todos; se a importação falhar, ficam os antigos.
   */
  const importarConteudos = async (linhas, { tipo = "conteúdo", substituirIds = [] } = {}) => {
    const base = ordemAgora();
    const rows = linhas.map((l, i) => ({ ...l, marca_id: marcaAtual, ordem: base + i }));
    const criados = [];
    let falhou = false;
    for (let i = 0; i < rows.length; i += 50) {
      const { data, error } = await supabase.from("marketing_conteudos").insert(rows.slice(i, i + 50)).select();
      if (error) { avisar(`Erro ao importar: ${error.message}`, "error"); falhou = true; break; }
      criados.push(...(data || []));
    }
    let apagados = [];
    if (!falhou && substituirIds.length) {
      for (let i = 0; i < substituirIds.length; i += 100) {
        const lote = substituirIds.slice(i, i + 100);
        const { error } = await supabase.from("marketing_conteudos").delete().in("id", lote);
        if (error) { avisar(`Os novos entraram, mas não foi possível apagar os antigos: ${error.message}`, "error"); break; }
        apagados = apagados.concat(lote);
      }
    } else if (falhou && substituirIds.length && criados.length) {
      avisar(`A importação parou a meio: entraram ${criados.length} e os antigos NÃO foram apagados. Reveja os repetidos.`, "error");
    }
    if (criados.length || apagados.length) {
      const fora = new Set(apagados);
      setConteudos((prev) => [...prev.filter((c) => !fora.has(c.id)), ...criados]);
      // Contagens por marca/etapa (sem ids): tira uma entrada por cada antigo apagado e junta os novos
      const tirar = conteudos.filter((c) => fora.has(c.id)).map((c) => `${c.marca_id}|${c.estado}`);
      setResumo((prev) => {
        const falta = [...tirar];
        const resto = prev.filter((r) => {
          const k = falta.indexOf(`${r.marca_id}|${r.estado}`);
          if (k < 0) return true;
          falta.splice(k, 1);
          return false;
        });
        return [...resto, ...criados.map((c) => ({ marca_id: c.marca_id, estado: c.estado }))];
      });
      const n = criados.length;
      if (!falhou) {
        avisar(tipo === "ideia" ? `${n} ideia${n === 1 ? "" : "s"} guardada${n === 1 ? "" : "s"} no Banco de Ideias.`
          : `${n} conteúdo${n === 1 ? "" : "s"} importado${n === 1 ? "" : "s"}${apagados.length ? ` · ${apagados.length} antigo${apagados.length === 1 ? "" : "s"} substituído${apagados.length === 1 ? "" : "s"}` : ""}.`);
      }
    }
    return criados.length;
  };

  /* ---------- estratégia (ciclos) ---------- */
  const criarCiclo = async (campos) => {
    const { data, error } = await supabase.from("marketing_ciclos").insert({ marca_id: marcaAtual, ...campos }).select().single();
    if (error) { avisar(`Não foi possível criar o ciclo: ${error.message}`, "error"); return null; }
    setCiclos((prev) => [data, ...prev].sort((a, b) => String(b.inicio || "").localeCompare(String(a.inicio || ""))));
    return data;
  };
  const patchCiclo = async (id, campos) => {
    const { data, error } = await supabase.from("marketing_ciclos").update(campos).eq("id", id).select().single();
    if (error) { avisar(`Não foi possível guardar: ${error.message}`, "error"); return false; }
    setCiclos((prev) => prev.map((c) => (c.id === id ? data : c)));
    return true;
  };
  const eliminarCiclo = async (id) => {
    const { error } = await supabase.from("marketing_ciclos").delete().eq("id", id);
    if (error) { avisar(`Não foi possível eliminar: ${error.message}`, "error"); return; }
    setCiclos((prev) => prev.filter((c) => c.id !== id));
    avisar("Ciclo eliminado.");
  };

  /**
   * Listas editáveis da marca (Objetivo da comunicação, Editorias): guarda a lista
   * inteira em marketing_marcas.guia.listas[campo] (junta ao guia mais recente).
   */
  const guardarLista = async (campo, nova) => {
    const m = marcas.find((x) => x.id === marcaAtual);
    if (!m) return;
    const guia = { ...(m.guia || {}), listas: { ...(m.guia?.listas || {}), [campo]: nova } };
    setMarcas((prev) => prev.map((x) => (x.id === m.id ? { ...x, guia } : x)));
    const { error } = await supabase.from("marketing_marcas").update({ guia }).eq("id", m.id);
    if (error) { avisar(`Não foi possível guardar a lista: ${error.message}`, "error"); setMarcas((prev) => prev.map((x) => (x.id === m.id ? m : x))); }
  };
  /** Renomear uma opção da lista: passa o novo nome para os conteúdos desta marca que a usavam. */
  const renomearValor = (campo, velho, novo) => {
    for (const c of conteudosRef.current.filter((x) => lista(x[campo]).includes(velho))) {
      patch(c.id, { [campo]: [...new Set(lista(c[campo]).map((v) => (v === velho ? novo : v)))] });
    }
  };

  const salvarGuia = async (guia) => {
    try {
      await salvarMarca(marcaAtual, { guia });
      return true;
    } catch (e) {
      avisar(`Não foi possível guardar o guia: ${e.message}`, "error");
      return false;
    }
  };
  const eliminarMarca = async (id) => {
    const { error } = await supabase.from("marketing_marcas").delete().eq("id", id);
    if (error) { avisar(`Não foi possível eliminar: ${error.message}`, "error"); return; }
    setMarcas((prev) => prev.filter((m) => m.id !== id));
  };

  /* ---------- personas ---------- */
  const criarPersona = async (campos) => {
    const { data, error } = await supabase.from("marketing_personas").insert({ marca_id: marcaAtual, ordem: personas.length + 1, ...campos }).select().single();
    if (error) { avisar(`Não foi possível criar a persona: ${error.message}`, "error"); return null; }
    setPersonas((prev) => [...prev, data]);
    return data;
  };
  const patchPersona = useCallback(async (id, campos) => {
    setPersonas((prev) => prev.map((p) => (p.id === id ? { ...p, ...campos } : p)));
    const { error } = await supabase.from("marketing_personas").update(campos).eq("id", id);
    if (error) avisar(`Não foi possível guardar a persona: ${error.message}`, "error");
  }, [avisar]);
  /** Elimina a persona e retira-a de persona_ids dos conteúdos que a usavam. */
  const eliminarPersona = async (id) => {
    const { error } = await supabase.from("marketing_personas").delete().eq("id", id);
    if (error) { avisar(`Não foi possível eliminar: ${error.message}`, "error"); return; }
    setPersonas((prev) => prev.filter((p) => p.id !== id));
    // Tira a persona dos conteúdos que a usavam
    const afetados = conteudos.filter((c) => (c.persona_ids || []).includes(id));
    for (const c of afetados) patch(c.id, { persona_ids: c.persona_ids.filter((x) => x !== id) });
    avisar("Persona eliminada.");
  };
  const importarPersonas = async (lista) => {
    if (!lista.length) return true;
    const linhas = lista.map((p, i) => ({ ...p, marca_id: marcaAtual, ordem: personas.length + i + 1 }));
    const { data, error } = await supabase.from("marketing_personas").insert(linhas).select();
    if (error) { avisar(`Não foi possível importar: ${error.message}`, "error"); return false; }
    setPersonas((prev) => [...prev, ...(data || [])]);
    const n = data?.length || 0;
    avisar(`${n} persona${n === 1 ? "" : "s"} importada${n === 1 ? "" : "s"}.`);
    return true;
  };

  /* ---------- recursos (catálogo, turmas, campanhas, leads, ativos, factos, regras, canais) ---------- */
  const criarRecurso = async (campos) => {
    const { data, error } = await supabase.from("marketing_recursos").insert({ marca_id: marcaAtual, ordem: ordemAgora(), ...campos }).select().single();
    if (error) { avisar(`Não foi possível criar: ${error.message}`, "error"); return null; }
    setRecursos((prev) => [...prev, data]);
    return data;
  };
  /**
   * Grava um recurso. Efeitos em cascata feitos AQUI (não na BD): renomear uma
   * campanha renomeia `campanha` nas peças e nos leads; renomear um curso (oferta)
   * atualiza `dados.oferta` das turmas/registos que o referem.
   */
  const patchRecurso = useCallback(async (id, campos) => {
    const antes = recursos.find((r) => r.id === id);
    setRecursos((prev) => prev.map((r) => (r.id === id ? { ...r, ...campos } : r)));
    const { error } = await supabase.from("marketing_recursos").update(campos).eq("id", id);
    if (error) { avisar(`Não foi possível guardar: ${error.message}`, "error"); setRecarregar((n) => n + 1); return; }
    // Renomear uma campanha renomeia-a nas peças e nos registos que a usam
    if (antes?.tipo === "campanha" && campos.titulo !== undefined && antes.titulo && campos.titulo.trim() && campos.titulo.trim() !== antes.titulo.trim()) {
      const velho = antes.titulo.trim();
      const novo = campos.titulo.trim();
      for (const c of conteudos.filter((x) => (x.campanha || "").trim() === velho)) patch(c.id, { campanha: novo });
      for (const l of recursos.filter((x) => x.tipo === "lead" && x.dados?.campanha === velho)) {
        const dados = { ...l.dados, campanha: novo };
        setRecursos((prev) => prev.map((r) => (r.id === l.id ? { ...r, dados } : r)));
        supabase.from("marketing_recursos").update({ dados }).eq("id", l.id).then(() => {});
      }
    }
    // Renomear um curso atualiza as turmas e os registos que o referem
    if (antes?.tipo === "oferta" && campos.titulo !== undefined && antes.titulo && campos.titulo.trim() && campos.titulo !== antes.titulo) {
      for (const t of recursos.filter((x) => x.dados?.oferta === antes.titulo)) {
        const dados = { ...t.dados, oferta: campos.titulo };
        setRecursos((prev) => prev.map((r) => (r.id === t.id ? { ...r, dados } : r)));
        supabase.from("marketing_recursos").update({ dados }).eq("id", t.id).then(() => {});
      }
    }
  }, [recursos, conteudos, patch, avisar]);
  const eliminarRecurso = async (id) => {
    const r = recursos.find((x) => x.id === id);
    setRecursos((prev) => prev.filter((x) => x.id !== id));
    const { error } = await supabase.from("marketing_recursos").delete().eq("id", id);
    if (error) { avisar(`Não foi possível eliminar: ${error.message}`, "error"); setRecarregar((n) => n + 1); return; }
    if (r?.tipo === "oferta") for (const c of conteudos.filter((x) => (x.oferta_ids || []).includes(id))) patch(c.id, { oferta_ids: c.oferta_ids.filter((x) => x !== id) });
    avisar("Eliminado.");
  };

  /* ---------- derivados ---------- */
  const pessoa = useCallback((id) => perfis.find((p) => p.id === id) || null, [perfis]);

  // Contagens nos botões das marcas: outras marcas vêm do `resumo` (só marca_id/estado);
  // a marca atual conta a partir dos conteúdos já carregados.
  const contagemMarcas = useMemo(() => {
    const out = {};
    for (const r of resumo) if (r.marca_id !== marcaAtual && r.estado !== "ideia" && r.estado !== "arquivado") out[r.marca_id] = (out[r.marca_id] || 0) + 1;
    out[marcaAtual] = conteudos.filter((c) => c.estado !== "ideia" && c.estado !== "arquivado").length;
    return out;
  }, [resumo, conteudos, marcaAtual]);

  const contagemTotal = useMemo(() => {
    const out = {};
    for (const r of resumo) if (r.marca_id !== marcaAtual) out[r.marca_id] = (out[r.marca_id] || 0) + 1;
    out[marcaAtual] = conteudos.length;
    return out;
  }, [resumo, conteudos, marcaAtual]);

  const filtrados = useMemo(() => {
    const q = norm(busca.trim());
    return conteudos.filter((c) => {
      if (fResp === "__eu__" ? !idsResp(c).includes(user?.id) : fResp && !idsResp(c).includes(fResp)) return false;
      if (fCanal && !(c.canais || []).includes(fCanal)) return false;
      if (fCamp && (c.campanha || "") !== fCamp) return false;
      if (q && !norm(`${c.titulo} ${c.headline || ""} ${(c.hashtags || []).join(" ")} ${lista(c.formato).join(" ")} ${c.campanha || ""}`).includes(q)) return false;
      return true;
    });
  }, [conteudos, busca, fResp, fCanal, fCamp, user?.id]);

  const colunas = useMemo(() => {
    const out = Object.fromEntries(ETAPAS.map((e) => [e.id, []]));
    for (const c of filtrados) if (out[c.estado]) out[c.estado].push(c);
    for (const k of Object.keys(out)) out[k].sort((a, b) => a.ordem - b.ordem);
    return out;
  }, [filtrados]);

  const ideias = useMemo(() => filtrados.filter((c) => c.estado === "ideia").sort((a, b) => new Date(b.created_at) - new Date(a.created_at)), [filtrados]);
  const ideiasVisiveis = useMemo(() => {
    const l = ideias.filter((it) => ideiaPassaData(it, ideiaData, ideiaDe, ideiaAte));
    if (ideiaOrdem === "publicacao") {
      // por data da 1.ª publicação (mais próxima primeiro); sem data no fim
      return [...l].sort((a, b) => (a.data_publicacao ? new Date(a.data_publicacao).getTime() : Infinity) - (b.data_publicacao ? new Date(b.data_publicacao).getTime() : Infinity));
    }
    return l;
  }, [ideias, ideiaData, ideiaDe, ideiaAte, ideiaOrdem]);
  const arquivo = useMemo(() => filtrados.filter((c) => c.estado === "arquivado").sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at)), [filtrados]);
  const noCalendario = useMemo(() => filtrados.filter((c) => c.estado !== "arquivado"), [filtrados]);

  const stats = useMemo(() => {
    const agora = new Date();
    const emCurso = conteudos.filter((c) => ETAPAS_ANTES_AGENDAR.includes(c.estado)).length;
    const paraAprovar = conteudos.filter((c) => c.estado === "aprovacao").length;
    const semana = conteudos.filter((c) => c.estado !== "arquivado" && c.data_publicacao && (() => { const n = diasAte(c.data_publicacao); return n >= 0 && n <= 7; })()).length;
    const publicados = conteudos.filter((c) => c.estado === "publicado" && c.data_publicacao && new Date(c.data_publicacao).getMonth() === agora.getMonth() && new Date(c.data_publicacao).getFullYear() === agora.getFullYear()).length;
    const atrasados = conteudos.filter((c) => ETAPAS_ANTES_AGENDAR.includes(c.estado) && c.data_entrega && diasAte(c.data_entrega) < 0).length;
    return { emCurso, paraAprovar, semana, publicados, atrasados };
  }, [conteudos]);

  const frentes = useMemo(() => [...new Set(ciclos.flatMap((c) => frentesDoCiclo(c)))], [ciclos]);
  // No painel: as da Estratégia (macro) + as escritas à mão noutros conteúdos
  const frentesPainel = useMemo(() => [...new Set([...frentes, ...conteudos.map((c) => (c.frente || "").trim()).filter(Boolean)])], [frentes, conteudos]);
  const marcos = useMemo(() => ciclos.flatMap((c) => (c.dados?.analise?.marcos || []).filter((m) => m.data).map((m) => ({ ...m, ciclo: c.nome }))), [ciclos]);
  const personaPorId = useMemo(() => Object.fromEntries(personas.map((p) => [p.id, p])), [personas]);
  const sugestoesPilar = useMemo(() => [...new Set(conteudos.flatMap((c) => lista(c.pilar)))], [conteudos]);
  const campanhas = useMemo(() => [...new Set([
    ...recursos.filter((r) => r.tipo === "campanha").map((r) => (r.titulo || "").trim()),
    ...conteudos.map((c) => (c.campanha || "").trim()),
  ].filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt")), [conteudos, recursos]);
  const ofertas = useMemo(() => recursos.filter((r) => r.tipo === "oferta"), [recursos]);
  const turmas = useMemo(() => recursos.filter((r) => r.tipo === "turma"), [recursos]);
  const regras = useMemo(() => recursos.filter((r) => r.tipo === "regra"), [recursos]);
  const factosPendentes = useMemo(() => recursos.filter((r) => r.tipo === "facto" && r.estado === "a_confirmar").length, [recursos]);

  const aberto = conteudos.find((c) => c.id === abertoId) || null;
  /** Ids das peças de uma campanha (para somar o tempo da campanha) */
  const idsDaCampanha = useCallback((nome) => conteudos.filter((c) => (c.campanha || "").trim() === nome).map((c) => c.id), [conteudos]);

  /* ---------- arrastar no quadro ---------- */
  /**
   * Largar um cartão numa coluna do quadro. A `ordem` é um número real: entre dois
   * cartões usa a média (não é preciso renumerar). Largar em "Aprovação" NÃO muda
   * a etapa: abre a peça na secção Aprovação para escolher aprovadores.
   */
  const largarNaColuna = (colId) => {
    if (!drag) return;
    const fim = () => { setDrag(null); setDropCol(null); setDropAntes(null); };
    let itens = drag.ids.map((id) => conteudos.find((c) => c.id === id)).filter(Boolean);

    // Para ir para aprovação é preciso escolher quem aprova: uma peça de cada vez
    const paraAprovar = colId === "aprovacao" ? itens.filter((c) => c.estado !== "aprovacao") : [];
    if (paraAprovar.length) {
      if (itens.length === 1) {
        setAbrirSecao("aprovacao");
        setAbertoId(itens[0].id);
        avisar("Escolha quem aprova e carregue em «Enviar para aprovação».");
        fim();
        return;
      }
      avisar(`Para Aprovação, arraste uma peça de cada vez (é preciso escolher quem aprova). ${paraAprovar.length} ficaram onde estavam.`, "error");
      itens = itens.filter((c) => c.estado === "aprovacao");
    }
    if (!itens.length) { fim(); return; }

    // `ordem` é um número real: os cartões largados ficam seguidos, entre os vizinhos (sem renumerar)
    const ids = new Set(itens.map((c) => c.id));
    const lista = (colunas[colId] || []).filter((c) => !ids.has(c.id));
    const idx = dropAntes ? lista.findIndex((c) => c.id === dropAntes) : -1;
    let ordemDe;
    if (idx >= 0) {
      const depois = lista[idx].ordem;
      const antes = idx > 0 ? lista[idx - 1].ordem : depois - 1;
      ordemDe = (k) => antes + ((depois - antes) * (k + 1)) / (itens.length + 1);
    } else {
      const base = lista.length ? lista[lista.length - 1].ordem : ordemAgora() - 1;
      ordemDe = (k) => base + k + 1;
    }
    let movidos = 0;
    itens.forEach((it, k) => {
      const ordem = ordemDe(k);
      if (it.estado !== colId || it.ordem !== ordem) { patch(it.id, { estado: colId, ordem }); movidos += 1; }
    });
    if (itens.length > 1) {
      setSelecao(new Set());
      if (movidos) avisar(`${movidos} conteúdos movidos para ${ETAPAS.find((e) => e.id === colId)?.label || colId}.`);
    }
    fim();
  };

  /* ---------- seleção de vários cartões ---------- */
  const alternarSelecao = (id) => setSelecao((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  // Só contam os cartões que ainda estão no quadro desta marca
  const selecionados = useMemo(() => {
    if (!selecao.size) return [];
    const visiveis = ETAPAS.flatMap((e) => colunas[e.id] || []);
    return visiveis.filter((c) => selecao.has(c.id)).map((c) => c.id);
  }, [selecao, colunas]);
  useEffect(() => {
    if (!selecao.size) return undefined;
    const tecla = (e) => { if (e.key === "Escape" && !abertoId) setSelecao(new Set()); };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [selecao, abertoId]);

  /** Começa a arrastar: se o cartão está selecionado, levam-se todos os selecionados (pela ordem do quadro). */
  const comecarArrastar = (e, it) => {
    const ids = selecionados.includes(it.id) && selecionados.length > 1 ? selecionados : [it.id];
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", ids.join(","));
    if (ids.length > 1) {
      // Imagem do arrasto: "3 conteúdos"
      const fantasma = document.createElement("div");
      fantasma.className = "mk-drag-pilha";
      fantasma.textContent = `${ids.length} conteúdos`;
      document.body.appendChild(fantasma);
      e.dataTransfer.setDragImage(fantasma, 16, 16);
      setTimeout(() => fantasma.remove(), 0);
    }
    setDrag({ id: it.id, ids });
  };

  const adicionarIdeia = async (e) => {
    e.preventDefault();
    const t = novaIdeia.trim();
    if (!t) return;
    setNovaIdeia("");
    await criar({ estado: "ideia", titulo: t });
    avisar("Ideia guardada.");
  };

  const carregando = !baseOk || (marcaAtual && carregadoPara !== marcaAtual);

  /* ---------- render ---------- */
  return (
    <div className="mk-page" style={{ "--brand": marca?.cor || "#2563eb" }}>
      {toast && (
        <div className={`mk-toast ${toast.tipo === "error" ? "is-error" : ""}`} key={toast.key}>
          {toast.tipo === "error" ? <I.Alert size={16} /> : <I.Check size={16} />} {toast.msg}
        </div>
      )}

      <header className="mk-hero">
        <div className="mk-hero-bg"><span className="mk-orb mk-orb-a" /><span className="mk-orb mk-orb-b" /><span className="mk-dots" /></div>
        <div className="mk-hero-row">
          <div className="mk-hero-main">
            <span className="mk-hero-icon"><I.Megaphone size={26} /></span>
            <div>
              <h1>Marketing</h1>
              <p>Do banco de ideias à publicação — tudo por marca, num só sítio.</p>
            </div>
          </div>
          <div className="mk-hero-actions">
            <button type="button" className="mk-hero-btn mk-ia-hero-btn" onClick={() => { setTab("ideias"); setIaAberto(true); }} disabled={!marcaAtual}><I.Sparkle size={16} /> Ideias com IA</button>
            <button type="button" className="mk-hero-btn" onClick={() => setTab("ideias")}><I.Bulb size={16} /> Nova ideia</button>
            <button type="button" className="mk-cta" onClick={() => criar({ estado: ETAPA_INICIAL })} disabled={!marcaAtual}><I.Plus size={16} sw={2.6} /> Novo conteúdo</button>
          </div>
        </div>

        <div className="mk-hero-tools">
          <div className="mk-brands" role="tablist" aria-label="Marca">
            {marcasVisiveis.map((m) => (
              <button key={m.id} type="button" role="tab" aria-selected={m.id === marcaAtual} className={m.id === marcaAtual ? "is-on" : ""} style={{ "--c": m.cor }} onClick={() => escolherMarca(m.id)}>
                <MarcaLogo marca={m} size={20} />{m.nome}<em>{contagemMarcas[m.id] || 0}</em>
              </button>
            ))}
            <button aria-label="Gerir marcas" type="button" className="mk-brands-gear" onClick={() => setGerirMarcas(true)} title="Gerir marcas"><I.Settings size={16} /></button>
          </div>
          <div className="mk-hero-stats">
            <span className="mk-stat"><strong>{stats.emCurso}</strong> em curso</span>
            <span className={`mk-stat ${stats.paraAprovar ? "is-alert" : ""}`}><strong>{stats.paraAprovar}</strong> para aprovar</span>
            <span className="mk-stat"><strong>{stats.semana}</strong> nos próximos 7 dias</span>
            <span className="mk-stat"><strong>{stats.publicados}</strong> publicados este mês</span>
            {stats.atrasados > 0 && <span className="mk-stat is-late"><strong>{stats.atrasados}</strong> com entrega atrasada</span>}
          </div>
        </div>
      </header>

      <div className="mk-toolbar">
        <SlidingTabs
          value={tab}
          onChange={setTab}
          ariaLabel="Vistas"
          tabs={[
            { id: "fluxo", label: "Fluxo", icon: <I.Board size={16} />, count: ETAPAS.reduce((n, e) => n + (colunas[e.id]?.length || 0), 0) },
            { id: "calendario", label: "Calendário", icon: <I.Calendar size={16} /> },
            { id: "ideias", label: "Ideias", icon: <I.Bulb size={16} />, count: ideias.length },
            { id: "personas", label: "Personas", icon: <I.User size={16} />, count: personas.length },
            { id: "estrategia", label: "Estratégia", icon: <I.Target size={16} />, count: ciclos.length || undefined },
            { id: "marca", label: "Marca", icon: <I.Book size={16} /> },
            { id: "recursos", label: "Recursos", icon: <I.Layers size={16} />, count: factosPendentes || undefined },
            { id: "arquivo", label: "Arquivo", icon: <I.Archive size={16} />, count: arquivo.length },
          ]}
        />
        <span className="mk-spacer" />
        {["fluxo", "calendario", "ideias", "arquivo"].includes(tab) && (<>
        <label className="mk-search">
          <I.Search size={16} />
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Procurar tema, hook, #hashtag…" />
          {busca && <button type="button" onClick={() => setBusca("")} aria-label="Limpar"><I.X size={14} /></button>}
        </label>
        <FancySelect
          className="mk-filter"
          value={fResp}
          onChange={setFResp}
          icon={<I.User size={15} />}
          menuWidth={260}
          options={[
            { value: "", label: "Toda a equipa" },
            { value: "__eu__", label: "Os meus" },
            ...perfis.map((p) => ({ value: p.id, label: p.nome || "Sem nome", icon: <Avatar pessoa={p} size={20} /> })),
          ]}
        />
        <FancySelect
          className="mk-filter"
          value={fCanal}
          onChange={setFCanal}
          menuWidth={220}
          options={[{ value: "", label: "Todos os canais" }, ...CANAIS.map((c) => ({ value: c.id, label: c.id, icon: <b className="mk-canal-dot" style={{ background: c.cor }}>{c.sigla}</b> }))]}
        />
        {campanhas.length > 0 && (
          <FancySelect
            className="mk-filter"
            value={fCamp}
            onChange={setFCamp}
            icon={<I.Flag size={14} />}
            menuWidth={320}
            options={[{ value: "", label: "Todas as campanhas" }, ...campanhas.map((c) => {
              const ids = idsDaCampanha(c);
              const min = crono.tempoDe(ids).total;
              return { value: c, label: c, hint: `${ids.length} peças${min >= 1 ? ` · ${formatarMinutos(min)}` : ""}` };
            })]}
          />
        )}
        <button type="button" className="mk-btn is-ghost mk-import-btn" onClick={() => setImportarFluxo(true)} title="Importar o CSV do Fluxo de Conteúdos / Banco de Ideias do Notion"><I.Archive size={15} /> Importar</button>
        </>)}
      </div>

      {carregando ? (
        <div className="mk-loading"><span className="mk-spinner" /> A carregar…</div>
      ) : !marca ? (
        <div className="mk-empty">
          <I.Megaphone size={34} />
          <h3>Ainda não há marcas</h3>
          <p>Crie a primeira marca para começar a planear conteúdos.</p>
          <button type="button" className="mk-btn is-primary" onClick={() => setGerirMarcas(true)}><I.Plus size={15} /> Criar marca</button>
        </div>
      ) : tab === "fluxo" ? (
        <>
        {/* Tempo da campanha filtrada (todas as pessoas, todas as peças) */}
        {fCamp && (() => {
          const ids = idsDaCampanha(fCamp);
          const tempo = crono.tempoDe(ids);
          const pecas = conteudos.filter((c) => ids.includes(c.id)).map((c) => ({ id: c.id, titulo: c.titulo, minutos: crono.tempoDe(c.id).total }));
          return <CampanhaTempo nome={fCamp} tempo={tempo} pecas={pecas} nPecas={ids.length} perfis={perfis} userId={user?.id} onAbrir={setAbertoId} />;
        })()}
        {selecionados.length > 0 && (
          <div className="mk-selbar" role="status">
            <b>{selecionados.length}</b> selecionado{selecionados.length === 1 ? "" : "s"}
            <span>Arraste um deles para mover todos de uma vez, ou elimine-os. Clique noutros cartões para juntar ou tirar.</span>
            <span className="mk-spacer" />
            {confirmarApagar === selecionados.join(",") ? (<>
              <button
                type="button"
                className="mk-btn is-danger is-sm"
                autoFocus
                onClick={() => { const ids = selecionados; setConfirmarApagar(null); setSelecao(new Set()); eliminarVarios(ids); }}
              >
                <I.Trash size={14} /> Eliminar {selecionados.length} definitivamente
              </button>
              <button type="button" className="mk-btn is-ghost is-sm" onClick={() => setConfirmarApagar(null)}>Cancelar</button>
            </>) : (
              <button type="button" className="mk-btn is-ghost is-sm mk-selbar-del" onClick={() => setConfirmarApagar(selecionados.join(","))}>
                <I.Trash size={14} /> Eliminar
              </button>
            )}
            <button type="button" className="mk-btn is-ghost is-sm" onClick={() => setSelecao(new Set())}>Limpar (Esc)</button>
          </div>
        )}
        <QuadroDeslizante seletor="mk-board">
        <div className="mk-board" key={marcaAtual}>
          {ETAPAS.map((etapa, ci) => {
            const lista = colunas[etapa.id] || [];
            return (
              <section
                key={etapa.id}
                className={`mk-col ${dropCol === etapa.id ? "is-over" : ""}`}
                style={{ "--c": etapa.cor, animationDelay: `${ci * 40}ms` }}
                onDragOver={(e) => { if (drag) { e.preventDefault(); setDropCol(etapa.id); } }}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) { setDropCol(null); setDropAntes(null); } }}
                onDrop={(e) => { e.preventDefault(); largarNaColuna(etapa.id); }}
              >
                <header className="mk-col-head" title={etapa.dica}>
                  <i />
                  <h3>{etapa.label}</h3>
                  <em>{lista.length}</em>
                  <span className="mk-spacer" />
                  <button aria-label={`Novo em ${etapa.label}`} type="button" className="mk-icon-btn is-sm" title={`Novo em ${etapa.label}`} onClick={() => criar({ estado: etapa.id })}><I.Plus size={15} /></button>
                </header>
                <div className="mk-col-body">
                  {lista.map((it) => (
                    <Cartao
                      key={it.id}
                      it={it}
                      pessoas={idsResp(it).map(pessoa).filter(Boolean)}
                      aprovadores={(it.aprovadores || []).map(pessoa).filter(Boolean)}
                      personasDoItem={(it.persona_ids || []).map((id) => personaPorId[id]).filter(Boolean)}
                      crono={{
                        tempo: crono.tempoDe(it.id),
                        meuAqui: crono.meuAtivo?.conteudo_id === it.id,
                        inicio: crono.meuAtivo?.start_time,
                        desativado: crono.aMudar,
                        onIniciar: () => crono.iniciar(it),
                        onParar: crono.parar,
                        nomeDe: (id) => pessoa(id)?.nome?.split(" ")[0],
                      }}
                      arrastando={Boolean(drag?.ids.includes(it.id))}
                      dropAntes={dropAntes === it.id && !drag?.ids.includes(it.id)}
                      selecionado={selecao.has(it.id)}
                      emSelecao={selecionados.length > 0}
                      onSelecionar={() => alternarSelecao(it.id)}
                      onAbrir={(e) => {
                        // Ctrl/⌘/Shift + clique (ou clique com seleção ativa) seleciona em vez de abrir
                        if (e && (e.ctrlKey || e.metaKey || e.shiftKey || selecionados.length > 0)) { alternarSelecao(it.id); return; }
                        setAbertoId(it.id);
                      }}
                      onDragStart={(e) => comecarArrastar(e, it)}
                      onDragEnd={() => { setDrag(null); setDropCol(null); setDropAntes(null); }}
                      onDragOverCard={(e) => {
                        if (!drag) return;
                        const r = e.currentTarget.getBoundingClientRect();
                        const metadeDeCima = e.clientY < r.top + r.height / 2;
                        if (metadeDeCima) setDropAntes(it.id);
                        else {
                          const idx = lista.findIndex((c) => c.id === it.id);
                          setDropAntes(lista[idx + 1]?.id || null);
                        }
                      }}
                    />
                  ))}
                  {lista.length === 0 && (
                    <button type="button" className="mk-col-empty" onClick={() => criar({ estado: etapa.id })}>
                      {drag ? "Largar aqui" : etapa.dica}
                    </button>
                  )}
                </div>
              </section>
            );
          })}
        </div>
        </QuadroDeslizante>
        </>
      ) : tab === "estrategia" ? (
        <Estrategia
          key={marcaAtual}
          marca={marca}
          ciclos={ciclos}
          personas={personas}
          conteudos={conteudos}
          onCriar={criarCiclo}
          onPatch={patchCiclo}
          onEliminar={eliminarCiclo}
          avisar={avisar}
        />
      ) : tab === "recursos" ? (
        <Recursos
          key={marcaAtual}
          marca={marca}
          recursos={recursos}
          conteudos={conteudos}
          frentes={frentes}
          onCriar={criarRecurso}
          onPatch={patchRecurso}
          onEliminar={eliminarRecurso}
          onAbrirConteudo={setAbertoId}
        />
      ) : tab === "marca" ? (
        <MarcaGuia marca={marca} onSalvarGuia={salvarGuia} avisar={avisar} />
      ) : tab === "personas" ? (
        <Personas
          marca={marca}
          personas={personas}
          conteudos={conteudos}
          onCriar={criarPersona}
          onPatch={patchPersona}
          onEliminar={eliminarPersona}
          onImportar={importarPersonas}
          avisar={avisar}
        />
      ) : tab === "calendario" ? (
        <CalendarioEditorial itens={noCalendario} marcos={marcos} onAbrir={setAbertoId} onPatch={patch} onCriar={(base) => criar({ estado: ETAPA_INICIAL, ...base })} />
      ) : tab === "ideias" ? (
        <div className="mk-ideas">
          <form className="mk-idea-new" onSubmit={adicionarIdeia}>
            <span className="mk-idea-new-ico"><I.Bulb size={20} /></span>
            <input value={novaIdeia} onChange={(e) => setNovaIdeia(e.target.value)} placeholder={`Tive uma ideia para a ${marca.nome}…`} autoFocus />
            <button type="submit" className="mk-btn is-primary" disabled={!novaIdeia.trim()}>Guardar ideia</button>
            <button type="button" className="mk-btn mk-ia-btn" onClick={() => setIaAberto(true)}><I.Sparkle size={15} /> Assistente de ideias</button>
          </form>
          {ideias.length > 0 && (
            <div className="mk-idea-filtros">
              <span className="mk-idea-filtros-tit"><I.Calendar size={14} /> 1.ª publicação</span>
              <div className="mk-idea-chips" role="group" aria-label="Filtrar pela data da 1.ª publicação">
                {FILTROS_DATA_IDEIA.map((f) => {
                  const n = f.id === "intervalo" ? null : ideias.filter((it) => ideiaPassaData(it, f.id, "", "")).length;
                  return (
                    <button key={f.id} type="button" className={ideiaData === f.id ? "is-on" : ""} aria-pressed={ideiaData === f.id} onClick={() => setIdeiaData(f.id)}>
                      {f.label}{n != null && <b>{n}</b>}
                    </button>
                  );
                })}
              </div>
              {ideiaData === "intervalo" && (
                <span className="mk-idea-intervalo">
                  <input type="date" className="mk-input" value={ideiaDe} onChange={(e) => setIdeiaDe(e.target.value)} aria-label="Desde" />
                  <span>até</span>
                  <input type="date" className="mk-input" value={ideiaAte} onChange={(e) => setIdeiaAte(e.target.value)} aria-label="Até" />
                </span>
              )}
              <span className="mk-spacer" />
              <label className="mk-idea-ordem">
                Ordenar
                <SelectModerno value={ideiaOrdem} onChange={(e) => setIdeiaOrdem(e.target.value)} aria-label="Ordenar ideias" className="mk-idea-ordem-sel">
                  <option value="recentes">Mais recentes</option>
                  <option value="publicacao">Data de publicação</option>
                </SelectModerno>
              </label>
            </div>
          )}
          {ideias.length === 0 ? (
            <div className="mk-empty is-soft">
              <I.Bulb size={30} />
              <h3>O banco de ideias está vazio</h3>
              <p>Escreva acima qualquer ideia — depois desenvolve-a e passa-a para o fluxo quando fizer sentido.</p>
            </div>
          ) : (
            ideiasVisiveis.length === 0 ? (
            <div className="mk-empty is-soft">
              <I.Calendar size={30} />
              <h3>Nenhuma ideia com esta data</h3>
              <p>Experimenta outro filtro, ou define a data da 1.ª publicação na ficha da ideia.</p>
              <button type="button" className="mk-btn is-soft" onClick={() => setIdeiaData("todas")}>Ver todas</button>
            </div>
            ) : (
            <div className="mk-idea-grid">
              {ideiasVisiveis.map((it, i) => {
                const autor = pessoa(it.created_by);
                const pub = etiquetaPublicacao(it.data_publicacao);
                return (
                  <article key={it.id} className="mk-idea" style={{ animationDelay: `${Math.min(i, 12) * 30}ms` }} {...clicavel(() => setAbertoId(it.id))}>
                    {(avaliacaoInfo(it.avaliacao) || prioridadeInfo(it.prioridade) || pub) && (
                      <div className="mk-idea-badges">
                        {pub && <span className={`mk-idea-pub ${pub.tom}`} title="Data da 1.ª publicação"><I.Calendar size={12} /> {pub.txt}{pub.quando && <em>{pub.quando}</em>}</span>}
                        {prioridadeInfo(it.prioridade) && <span className="mk-prio" style={{ "--c": prioridadeInfo(it.prioridade).cor }}><I.Flag size={12} sw={2.5} /> {prioridadeInfo(it.prioridade).label}</span>}
                        {avaliacaoInfo(it.avaliacao) && <span className="mk-aval" style={{ "--c": avaliacaoInfo(it.avaliacao).cor }}><i />{avaliacaoInfo(it.avaliacao).label}</span>}
                      </div>
                    )}
                    <h4>{it.titulo || <span className="mk-untitled">Sem título</span>}</h4>
                    {it.headline && <p className="mk-card-hook">{it.headline}</p>}
                    {(lista(it.formato).length > 0 || it.canais?.length > 0) && (
                      <div className="mk-idea-tags">
                        {lista(it.formato).map((f) => <span key={f} className="mk-fmt">{f}</span>)}
                        <span className="mk-canais">{(it.canais || []).map((c) => { const ci = canalInfo(c); return <b key={c} style={{ background: ci.cor }} title={c}>{ci.sigla}</b>; })}</span>
                      </div>
                    )}
                    <div className="mk-idea-foot">
                      <Avatar pessoa={autor} size={22} />
                      <span>{autor?.nome?.split(" ")[0] || "—"} · {fmtData(it.created_at, { hora: false })}</span>
                      <span className="mk-spacer" />
                      <button aria-label="Arquivar" type="button" className="mk-icon-btn is-sm" title="Arquivar" onClick={(e) => { e.stopPropagation(); arquivar(it); }}><I.Archive size={14} /></button>
                      <button type="button" className="mk-btn is-soft is-sm" onClick={(e) => { e.stopPropagation(); patch(it.id, { estado: ETAPA_INICIAL, ordem: ordemAgora() }); avisar("Passou para o fluxo (Curadoria)."); }}>
                        Para o fluxo <I.ArrowRight size={13} />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
            )
          )}
        </div>
      ) : (
        <div className="mk-archive">
          {arquivo.length === 0 ? (
            <div className="mk-empty is-soft"><I.Archive size={30} /><h3>Nada arquivado</h3><p>Ideias descartadas e conteúdos antigos aparecem aqui.</p></div>
          ) : arquivo.map((it) => {
            const antes = estadoInfo(it.estado_antes_arquivo || "ideia");
            return (
              <div key={it.id} className="mk-arch-row" {...clicavel(() => setAbertoId(it.id))}>
                <span className="mk-arch-dot" style={{ background: antes.cor }} />
                <div className="mk-arch-main">
                  <b>{it.titulo || "Sem título"}</b>
                  <span>Estava em {antes.label}{it.data_publicacao ? ` · ${fmtData(it.data_publicacao, { hora: false })}` : ""}</span>
                </div>
                <button type="button" className="mk-btn is-ghost is-sm" onClick={(e) => { e.stopPropagation(); restaurar(it); }}><I.Undo size={14} /> Restaurar</button>
              </div>
            );
          })}
        </div>
      )}

      {aberto && (
        <ConteudoDrawer
          key={aberto.id}
          item={aberto}
          marca={marca}
          perfis={perfis}
          userId={user?.id}
          userNome={pessoa(user?.id)?.nome}
          secaoInicial={abrirSecao}
          sugestoesPilar={sugestoesPilar}
          personas={personas}
          frentes={frentesPainel}
          frentesEstrategia={frentes}
          onGuardarLista={guardarLista}
          onRenomearValor={renomearValor}
          campanhas={campanhas}
          ofertas={ofertas}
          turmas={turmas}
          regras={regras}
          avisar={avisar}
          onPatch={patch}
          onAplicado={aplicarLocal}
          onClose={() => { setAbertoId(null); setAbrirSecao(null); }}
          onArquivar={arquivar}
          onRestaurar={restaurar}
          onEliminar={eliminar}
          crono={{
            tempo: crono.tempoDe(aberto.id),
            meuAqui: crono.meuAtivo?.conteudo_id === aberto.id,
            inicio: crono.meuAtivo?.start_time,
            aMudar: crono.aMudar,
            onIniciar: () => crono.iniciar(aberto),
            onParar: crono.parar,
            campanha: (aberto.campanha || "").trim()
              ? { nome: aberto.campanha.trim(), tempo: crono.tempoDe(idsDaCampanha(aberto.campanha.trim())) }
              : null,
          }}
        />
      )}

      {iaAberto && marca && (
        <AssistenteIdeias
          key={marca.id}
          marca={marca}
          personas={personas}
          onGuardar={(linhas) => importarConteudos(linhas, { tipo: "ideia" })}
          onClose={() => setIaAberto(false)}
        />
      )}

      {importarFluxo && marca && (
        <ImportarFluxo
          marca={marca}
          conteudos={conteudos}
          personas={personas}
          perfis={perfis}
          onClose={() => setImportarFluxo(false)}
          onImportar={importarConteudos}
        />
      )}

      {gerirMarcas && (
        <MarcasModal
          marcas={marcas}
          contagem={contagemTotal}
          onClose={() => setGerirMarcas(false)}
          onSalvar={salvarMarca}
          onEliminar={eliminarMarca}
        />
      )}
    </div>
  );
}
