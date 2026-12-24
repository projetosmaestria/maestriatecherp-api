const Sequelize = require("sequelize");
const ContasPagar = require("../../models/financeiro/contas_pagar");
const db_financeiro = require("../../databases/sq_financeiro");
const helper = require("../../utils/helper.util");
const filiais = require("../../utils/filiais_usuario");
const vencimentos = require("../../utils/vencimento");
const fornecedorColaborador = require("../../utils/fornecedor_colaborador");
const auditoria = require("../../utils/auditoria");
const bancoEmpresa = require("../../utils/banco_empresa");
const modulos = require("../../utils/modulos_cliente");
const tetoGastos = require("../../services/financeiro/teto_gastos");
const alcada = require("../../services/financeiro/alcada/motor");
const ContasPagarService = require("../../services/financeiro/contas_pagar");
const pagar = require("./contas_pagar");

/*
 * Financeiro > Pagamentos > Alteração dinâmica (TForm_AlteraTipoRecPag do desktop com Tag = 1,
 * FINANCEIRO/AlteraTipoRecPag.pas; decisões em api/docs/contas_pagar_alteracao_dinamica/decisoes.md).
 *
 *   POST /contas_pagar/alteracao_dinamica/previa   de → para por título, ignorados com o motivo, selos e avisos
 *   POST /contas_pagar/alteracao_dinamica          efetiva numa transação única (tudo ou nada)
 *
 * Corpo:
 *   { selecao: { codigos: [1, 2] } | { filtros: { ...os mesmos parâmetros da listagem GET /contas_pagar, inclusive avancado } },
 *     alteracoes: { tipo_pagamento: 12, plano_financeiro: 5, centro_custo: 3 | 0 (limpar),
 *                   projeto: { id_projeto: 4, id_atividade: 2 } | { id_projeto: 0 } (limpar),
 *                   vencimento: { modo: "dias" | "meses" | "data", valor: 10 | -5 | "2026-12-10" } },
 *     esperado: [códigos que a prévia mostrou como "alterar"]   (só na efetivação; obrigatório)
 *     offset, limit, somente: "alterar" | "ignorados"            (só na prévia) }
 *
 * Regras (o desktop grava um UPDATE só, sem conferir nada):
 *   - 152.01 para usar e 115.01 (consultar o contas a pagar); empresas liberadas, lista de fornecedores do colaborador e
 *     aprovação (sem 115.23 só os aprovados ou da cadeia do aprovador), como a listagem; o que o usuário não vê: 404;
 *   - só títulos em aberto: pagos (inclusive em parte) e agrupados em outro título ficam ignorados com o motivo; a
 *     situação é lida de novo, com trava das linhas, dentro da transação da gravação e, se mudou desde a prévia
 *     (esperado), responde 409 e nada é gravado;
 *   - título de faturamento (CHAVE_MVTO > 0): vencimento com 143.03, plano com 143.04, tipo com 143.05;
 *   - em remessa de pagamento (pagamento_titulo RE/AG): tipo e vencimento não mudam (cancelar o envio antes);
 *   - na alçada de aprovação: plano, centro de custo e projeto mudam, com o aviso de que a aprovação é reaberta (o
 *     gatilho alcada_ct_pagar_bu reabre); com rateio: plano, centro de custo e projeto não mudam (ajuste pelo Ratear);
 *   - teto de gastos (ATIVAR_TETO_GASTOS) conferido quando mudam plano, centro de custo ou projeto (115.22 passa);
 *   - vencimento: título sem vencimento é ignorado; antes do lançamento não muda; antes de hoje só avisa;
 *   - limpar o centro de custo: não vale nas empresas com "Centro de custo obrigatório";
 *   - comprador e acréscimo não são mexidos; limite de 500 títulos por vez; auditoria campo a campo por título e um
 *     resumo no log do desktop.
 */

const LIMITE = 500;
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const FIN = () => bancoEmpresa.banco("financeiro");
const consultar = (sql, replacements, transaction) => db_financeiro.query(sql, { replacements, type: Sequelize.QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => db_financeiro.query(sql, { replacements, transaction });
const escaparHtml = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dataBr = (d) => (d ? String(d).slice(0, 10).split("-").reverse().join("/") : "");
const hoje = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

const RAIZ = "Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos";
const PERMISSAO = {
  acessar: { codigo: "152.01", acao: "usar a alteração dinâmica dos pagamentos", caminho: `${RAIZ} &gt; 152 - Alterar tipos de pagamento &gt; Marcar Acessar (152.01)` },
  consultar: { codigo: "115.01", acao: "consultar o contas a pagar", caminho: `${RAIZ} &gt; Lançamentos/baixas &gt; 115 - Geral &gt; Marcar Consultar (115.01)` },
};
// Títulos gerados por faturamento (143 - Provenientes de faturamento), como no desktop
const PERMISSAO_FATURAMENTO = {
  vencimento: { codigo: "143.03", acao: "alterar o vencimento de títulos gerados por faturamento", caminho: `${RAIZ} &gt; Lançamentos/baixas &gt; 143 - Provenientes de faturamento &gt; Marcar Alterar Vencimento (143.03)` },
  plano_financeiro: { codigo: "143.04", acao: "alterar o plano financeiro de títulos gerados por faturamento", caminho: `${RAIZ} &gt; Lançamentos/baixas &gt; 143 - Provenientes de faturamento &gt; Marcar Alterar Plano de contas (143.04)` },
  tipo_pagamento: { codigo: "143.05", acao: "alterar o tipo de pagamento de títulos gerados por faturamento", caminho: `${RAIZ} &gt; Lançamentos/baixas &gt; 143 - Provenientes de faturamento &gt; Marcar Alterar Tipo de Pagamento (143.05)` },
};
const mensagem = (p) => `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho}</small>`;
const pode = async (req, codigo) => helper.ehSupervisor(req.supervisor) || !!req.restrito || !!(await helper.verificarPermissao(codigo, req.userId));

const ROTULOS = {
  tipo_pagamento: "Tipo de pagamento", plano_financeiro: "Plano financeiro", centro_custo: "Centro de custo",
  projeto: "Projeto / atividade", vencimento: "Vencimento",
};
// Ordem dos campos na prévia e no resumo
const CAMPOS = ["tipo_pagamento", "plano_financeiro", "centro_custo", "projeto", "vencimento"];
// Situações da alçada em que a troca de plano, centro ou projeto reabre a aprovação (X = fora da fila)
const SITUACOES_ALCADA = ["A", "P", "R", "AP"];

/* ------------------------------------------------------------------ datas */

const valida = (t) => /^\d{4}-\d{2}-\d{2}$/.test(t) && t > "1900-01-01" && !Number.isNaN(Date.parse(`${t}T00:00:00Z`))
  && new Date(`${t}T00:00:00Z`).toISOString().slice(0, 10) === t;
const iso = (d) => d.toISOString().slice(0, 10);

/** Novo vencimento: dias (negativo adianta), meses (31/01 + 1 = último dia de fevereiro) ou data fixa. */
function novoVencimento(atual, regra) {
  if (regra.modo === "data") return regra.valor;
  if (!valida(atual)) return "";
  const d = new Date(`${atual}T00:00:00Z`);
  if (regra.modo === "dias") {
    d.setUTCDate(d.getUTCDate() + regra.valor);
    return iso(d);
  }
  const dia = d.getUTCDate();
  const alvo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + regra.valor, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(dia, ultimo));
  return iso(alvo);
}

/* ------------------------------------------------------------------ pedido */

const temValor = (v) => v !== undefined && v !== null && v !== "";
const codigoDe = (v) => {
  const bruto = v && typeof v === "object" ? (v.codigo ?? v.valor) : v;
  const c = Number(helper.verificarDecodificarPk(bruto));
  return Number.isInteger(c) ? c : NaN;
};

/**
 * Valida as alterações pedidas e lê os nomes dos valores novos.
 * Devolve { problemas, alteracoes, novos } — alteracoes com os códigos e novos com o texto "nome (código)" para a tela.
 */
async function lerAlteracoes(corpo, transaction) {
  const a = (corpo && corpo.alteracoes) || {};
  const problemas = [];
  const alteracoes = {};
  const novos = {};

  if (temValor(a.tipo_pagamento)) {
    const c = codigoDe(a.tipo_pagamento);
    if (!(c > 0)) problemas.push("Tipo de pagamento inválido.");
    else {
      const [t] = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, ATIVO ativo FROM ${FIN()}.tip_rece WHERE CODIGO = :c`, { c }, transaction);
      if (!t) problemas.push(`Tipo de pagamento ${c} não encontrado.`);
      else if (String(t.ativo || "").toUpperCase() === "N") problemas.push(`O tipo de pagamento ${c} - ${t.nome} está inativo.`);
      else { alteracoes.tipo_pagamento = c; novos.tipo_pagamento = `${t.nome} (${c})`; }
    }
  }
  if (temValor(a.plano_financeiro)) {
    const c = codigoDe(a.plano_financeiro);
    if (!(c > 0)) problemas.push("Plano financeiro inválido.");
    else {
      const [p] = await consultar(`SELECT CODIGO codigo, TRIM(SUBSTRING_INDEX(NOME, '\\r', 1)) nome, TIPO tipo, ATIVO ativo FROM ${PRI()}.plano_financeiro WHERE CODIGO = :c`, { c }, transaction);
      if (!p) problemas.push(`Plano financeiro ${c} não encontrado.`);
      else if (String(p.tipo || "").toUpperCase() !== "O") problemas.push(`O plano financeiro ${c} - ${p.nome} não é operacional (só planos operacionais recebem títulos).`);
      else if (String(p.ativo || "").toUpperCase() === "N") problemas.push(`O plano financeiro ${c} - ${p.nome} está inativo.`);
      else { alteracoes.plano_financeiro = c; novos.plano_financeiro = `${p.nome} (${c})`; }
    }
  }
  if (temValor(a.centro_custo)) {
    const c = codigoDe(a.centro_custo);
    if (!(c >= 0)) problemas.push("Centro de custo inválido.");
    else if (c === 0) { alteracoes.centro_custo = 0; novos.centro_custo = "Sem centro de custo"; }
    else {
      const [cc] = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, ATIVO ativo FROM ${PRI()}.centro_custo WHERE CODIGO = :c`, { c }, transaction);
      if (!cc) problemas.push(`Centro de custo ${c} não encontrado.`);
      else if (String(cc.ativo || "").toUpperCase() === "N") problemas.push(`O centro de custo ${c} - ${cc.nome} está inativo.`);
      else { alteracoes.centro_custo = c; novos.centro_custo = `${cc.nome} (${c})`; }
    }
  }
  if (a.projeto && typeof a.projeto === "object" && temValor(a.projeto.id_projeto)) {
    const projeto = Number(a.projeto.id_projeto);
    const atividade = temValor(a.projeto.id_atividade) ? Number(a.projeto.id_atividade) : 0;
    if (!Number.isInteger(projeto) || projeto < 0 || !Number.isInteger(atividade) || atividade < 0) problemas.push("Projeto ou atividade inválidos.");
    else if (!(await modulos.ativo("projeto"))) problemas.push("O módulo Projeto não está liberado para esta empresa: o projeto dos títulos não pode ser alterado.");
    else if (projeto === 0) {
      if (atividade) problemas.push("Informe o projeto da atividade.");
      else { alteracoes.projeto = { id_projeto: null, id_atividade: null }; novos.projeto = "Sem projeto"; }
    } else {
      const [p] = await consultar(`SELECT ID_PROJETO id, TRIM(DESCRICAO) nome, ATIVO ativo FROM ${PUB()}.projeto WHERE ID_PROJETO = :c`, { c: projeto }, transaction);
      let at = null;
      if (atividade) [at] = await consultar(`SELECT ID_ATIVIDADE id, TRIM(DESCRICAO) nome, LIG_ID_PROJETO projeto FROM ${PUB()}.projeto_atividades WHERE ID_ATIVIDADE = :c`, { c: atividade }, transaction);
      if (!p) problemas.push(`Projeto ${projeto} não encontrado.`);
      else if (String(p.ativo || "").toUpperCase() === "N") problemas.push(`O projeto ${projeto} - ${p.nome} está inativo.`);
      else if (atividade && !at) problemas.push(`Atividade ${atividade} não encontrada.`);
      else if (atividade && n(at.projeto) !== projeto) problemas.push(`A atividade ${atividade} - ${at.nome} é de outro projeto.`);
      else {
        alteracoes.projeto = { id_projeto: projeto, id_atividade: atividade || null };
        novos.projeto = `${p.nome} (${projeto})${at ? ` / ${at.nome} (${atividade})` : ""}`;
      }
    }
  }
  if (a.vencimento && typeof a.vencimento === "object" && temValor(a.vencimento.valor)) {
    const modo = String(a.vencimento.modo || "");
    if (modo === "data") {
      const d = String(a.vencimento.valor).slice(0, 10);
      if (!valida(d)) problemas.push("Data de vencimento inválida.");
      else if (vencimentos.erro(d)) problemas.push(vencimentos.erro(d));
      else { alteracoes.vencimento = { modo, valor: d }; novos.vencimento = dataBr(d); }
    } else if (modo === "dias" || modo === "meses") {
      const q = Number(a.vencimento.valor);
      const max = modo === "dias" ? 3650 : 120;
      if (!Number.isInteger(q) || q === 0) problemas.push(`Informe quantos ${modo} adiar (positivo) ou adiantar (negativo), diferente de zero.`);
      else if (Math.abs(q) > max) problemas.push(`O vencimento pode ser adiado ou adiantado em até ${max} ${modo}.`);
      else {
        alteracoes.vencimento = { modo, valor: q };
        novos.vencimento = `${q > 0 ? "Adiar" : "Adiantar"} ${Math.abs(q)} ${Math.abs(q) === 1 ? modo.slice(0, -1).replace("se", "ês") : modo}`;
      }
    } else problemas.push("Escolha como mudar o vencimento: dias, meses ou data fixa.");
  }
  if (!problemas.length && !Object.keys(alteracoes).length) {
    problemas.push("Escolha ao menos um campo para alterar (tipo de pagamento, plano financeiro, centro de custo, projeto ou vencimento).");
  }
  return { problemas, alteracoes, novos };
}

/* ------------------------------------------------------------------ seleção */

const listaCodigos = (lista) => [...new Set((Array.isArray(lista) ? lista : String(lista || "").split(","))
  .map((c) => Number(helper.verificarDecodificarPk(c))).filter((c) => Number.isInteger(c) && c > 0))];

/** Códigos escolhidos: os marcados ou todos os filtrados (mesmos filtros da listagem). Devolve { codigos, total } ou { erro }. */
async function resolverSelecao(req, corpo) {
  const selecao = (corpo && corpo.selecao) || {};
  if (selecao.filtros && typeof selecao.filtros === "object") {
    const f = await pagar.montarFiltros(req, selecao.filtros);
    if (f.erro) return { erro: f.erro };
    const total = await ContasPagar.count({ where: f.where });
    if (total > LIMITE) return { codigos: [], total };
    const linhas = await ContasPagar.findAll({ where: f.where, attributes: ["codigo"], order: [["codigo", "ASC"]], raw: true });
    return { codigos: linhas.map((l) => Number(l.codigo)), total };
  }
  const codigos = listaCodigos(selecao.codigos);
  return { codigos, total: codigos.length, marcados: true };
}

/** Títulos com tudo o que a análise precisa (dentro da transação, com trava das linhas). */
async function lerTitulos(codigos, transaction) {
  if (!codigos.length) return [];
  const data = (c) => `IF(p.${c} > '1900-01-01', DATE_FORMAT(p.${c}, '%Y-%m-%d'), '')`;
  return consultar(`
    SELECT p.CODIGO codigo, p.FILIAL filial, TRIM(p.DOCUMENTO) documento, p.PARCELA parcela, p.FORNECEDOR fornecedor, p.VALOR valor,
           p.VALOR_PAGO valor_pago, ${data("DATA_PGTO")} data_pagamento, ${data("VENCIMENTO")} vencimento, ${data("DATA_LANCAMENTO")} data_lancamento,
           p.TIPO_PAGAMENTO tipo_pagamento, p.CENTRO_CUSTO plano_financeiro, p.DEPART centro_custo, p.ID_PROJETO id_projeto, p.ID_ATIVIDADE id_atividade,
           p.CHAVE_MVTO chave_mvto, p.AGRUP_DESTINO agrup_destino, p.LIBERADO_PAGAMENTO liberado_pagamento, p.COMPETENCIA competencia,
           (SELECT COUNT(*) FROM ${FIN()}.ct_rateio ra WHERE ra.PAGAR_ID = p.CODIGO AND ra.RECEBER_ID = 0) rateios
      FROM ${FIN()}.ct_pagar p
     WHERE p.CODIGO IN (:codigos)
     ORDER BY p.VENCIMENTO, p.CODIGO${transaction ? " FOR UPDATE" : ""}`, { codigos }, transaction);
}

/** Situação na alçada (aprovacao_titulo) e na remessa de pagamento (pagamento_titulo); base sem as tabelas: nada. */
async function situacoes(codigos, transaction) {
  if (!codigos.length) return { alcada: new Map(), remessa: new Map() };
  const [alc, rem] = await Promise.all([
    consultar(`SELECT PAGAR_ID c, SITUACAO s FROM ${FIN()}.aprovacao_titulo WHERE PAGAR_ID IN (:codigos)`, { codigos }, transaction).catch(() => []),
    consultar(`SELECT PAGAR_ID c, SITUACAO s FROM ${FIN()}.pagamento_titulo WHERE PAGAR_ID IN (:codigos) AND SITUACAO IN ('RE', 'AG')`, { codigos }, transaction).catch(() => []),
  ]);
  return { alcada: new Map(alc.map((l) => [Number(l.c), l.s])), remessa: new Map(rem.map((l) => [Number(l.c), l.s])) };
}

/** Nomes dos valores atuais (órfão: "código N (não encontrado)"). */
async function nomesAtuais(titulos, transaction) {
  const ids = (c) => [...new Set(titulos.map((t) => n(t[c])).filter((v) => v > 0)), -1];
  const [fornecedores, tipos, planos, centros, projetos, atividades, empresas, notas] = await Promise.all([
    consultar(`SELECT CODIGO c, TRIM(RAZAO_SOCIAL) nome, TRIM(NOME_FANTASIA) fantasia FROM ${PUB()}.cad_forn WHERE CODIGO IN (:l)`, { l: ids("fornecedor") }, transaction),
    consultar(`SELECT CODIGO c, TRIM(NOME) nome FROM ${FIN()}.tip_rece WHERE CODIGO IN (:l)`, { l: ids("tipo_pagamento") }, transaction),
    consultar(`SELECT CODIGO c, TRIM(SUBSTRING_INDEX(NOME, '\\r', 1)) nome FROM ${PRI()}.plano_financeiro WHERE CODIGO IN (:l)`, { l: ids("plano_financeiro") }, transaction),
    consultar(`SELECT CODIGO c, TRIM(NOME) nome FROM ${PRI()}.centro_custo WHERE CODIGO IN (:l)`, { l: ids("centro_custo") }, transaction),
    consultar(`SELECT ID_PROJETO c, TRIM(DESCRICAO) nome FROM ${PUB()}.projeto WHERE ID_PROJETO IN (:l)`, { l: ids("id_projeto") }, transaction),
    consultar(`SELECT ID_ATIVIDADE c, TRIM(DESCRICAO) nome FROM ${PUB()}.projeto_atividades WHERE ID_ATIVIDADE IN (:l)`, { l: ids("id_atividade") }, transaction).catch(() => []),
    consultar(`SELECT FILIAL c, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(NOME_REDUZ)) nome, CENTRO_CUSTO_OBRIGATORIO cc FROM ${PRI()}.empresas WHERE FILIAL IN (:l)`, { l: ids("filial") }, transaction),
    consultar(`SELECT nf.CODIGO c, nf.NUMERO_NF nome FROM ${PRI()}.cad_nf nf WHERE nf.CODIGO IN (:l)`, { l: ids("chave_mvto") }, transaction),
  ]);
  const mapa = (l) => new Map(l.map((x) => [Number(x.c), x]));
  return { fornecedores: mapa(fornecedores), tipos: mapa(tipos), planos: mapa(planos), centros: mapa(centros),
    projetos: mapa(projetos), atividades: mapa(atividades), empresas: mapa(empresas), notas: mapa(notas) };
}

const rotulo = (mapa, codigo, vazio) => {
  const c = n(codigo);
  if (!c) return vazio;
  const x = mapa.get(c);
  return x ? `${x.nome} (${c})` : `código ${c} (não encontrado)`;
};

/** Selos da prévia: nota fiscal (faturamento), em remessa de pagamento, na alçada, aprovado e rateio. */
function selosDo(t, sit) {
  const s = [];
  if (n(t.chave_mvto) > 0) s.push("nota_fiscal");
  if (sit.remessa) s.push("remessa");
  if (sit.alcada && SITUACOES_ALCADA.includes(sit.alcada)) s.push("alcada");
  else if (String(t.liberado_pagamento || "").toUpperCase() === "S") s.push("aprovado");
  if (n(t.rateios) > 0) s.push("rateio");
  return s;
}

/** Visibilidade da listagem: empresas liberadas, lista de fornecedores do colaborador e aprovação (115.23 ou cadeia). */
async function visiveisPara(req, titulos) {
  const permitidas = await filiais.permitidas(req);
  const semAprovacao = !(await require("../../utils/aprovacao_pagar").restricao(req));
  const daCadeia = semAprovacao ? [] : (await alcada.titulosDoAprovador(req.userId)).map(Number);
  const lista = [];
  for (const t of titulos) {
    if (permitidas !== null && !permitidas.includes(n(t.filial))) continue;
    if (!(await fornecedorColaborador.liberado(req, t.fornecedor))) continue;
    if (!semAprovacao && String(t.liberado_pagamento || "").toUpperCase() !== "S" && !daCadeia.includes(Number(t.codigo))
      && (await pagar.veSemAprovacao(req, n(t.filial))) === false) continue;
    lista.push(t);
  }
  return lista;
}

/**
 * Monta a prévia (e a efetivação, dentro da transação). Devolve { status, message, erros } em caso de recusa ou
 * { itens, alterar, ignorados, alteracoes, novos, porCampo, valorTotal, permissoesFaltando, reabreAlcada }.
 */
async function analisar(req, corpo, transaction) {
  if (!(await pode(req, PERMISSAO.acessar.codigo))) return { status: 403, message: mensagem(PERMISSAO.acessar), permissao: PERMISSAO.acessar.codigo };
  if (!(await pode(req, PERMISSAO.consultar.codigo))) return { status: 403, message: mensagem(PERMISSAO.consultar), permissao: PERMISSAO.consultar.codigo };

  const { problemas, alteracoes, novos } = await lerAlteracoes(corpo, transaction);
  if (problemas.length) return { status: 422, message: `Corrija o pedido:<br>- ${problemas.join("<br>- ")}`, erros: problemas };

  const selecao = await resolverSelecao(req, corpo);
  if (selecao.erro) return { status: selecao.erro.status, message: selecao.erro.message, erros: selecao.erro.erros };
  if (selecao.total > LIMITE || selecao.codigos.length > LIMITE) {
    const msg = `A alteração dinâmica atende até ${LIMITE} títulos por vez e a seleção tem ${selecao.total.toLocaleString("pt-BR")}. Refine os filtros (por exemplo, por empresa, fornecedor ou período) e faça em mais de uma etapa.`;
    return { status: 422, message: msg, erros: [msg] };
  }
  if (!selecao.codigos.length) {
    const msg = selecao.marcados ? "Marque ao menos um título ou escolha \"todos os filtrados\"." : "Nenhum título atende aos filtros.";
    return { status: 422, message: msg, erros: [msg] };
  }

  // Visibilidade da tela e empresas liberadas: o que o usuário não vê responde 404 (como a leitura e a exclusão)
  const titulos = await lerTitulos(selecao.codigos, transaction);
  const visiveis = await visiveisPara(req, titulos);
  const faltando = selecao.codigos.filter((c) => !visiveis.some((t) => Number(t.codigo) === c));
  if (faltando.length) {
    const msg = `Título(s) não encontrado(s): ${faltando.slice(0, 20).join(", ")}${faltando.length > 20 ? "…" : ""}. Eles podem ter sido excluídos ou não estão liberados para você; atualize a lista.`;
    return { status: 404, message: msg, erros: [msg] };
  }

  // Permissões que limitam os campos dos títulos gerados por faturamento (143)
  const PF = PERMISSAO_FATURAMENTO;
  const [p14303, p14304, p14305] = await Promise.all([PF.vencimento, PF.plano_financeiro, PF.tipo_pagamento].map((p) => pode(req, p.codigo)));
  const semPermissaoNota = { vencimento: !p14303 && PF.vencimento, plano_financeiro: !p14304 && PF.plano_financeiro, tipo_pagamento: !p14305 && PF.tipo_pagamento };
  const faltandoUsadas = new Map();
  const nomes = await nomesAtuais(visiveis, transaction);
  const sits = await situacoes(visiveis.map((t) => Number(t.codigo)), transaction);
  const dia = hoje();
  let reabreAlcada = 0;

  const itens = visiveis.map((t) => {
    const nf = n(t.chave_mvto) > 0;
    const fornecedor = nomes.fornecedores.get(n(t.fornecedor));
    const empresa = nomes.empresas.get(n(t.filial));
    const nota = nomes.notas.get(n(t.chave_mvto));
    const sit = { alcada: sits.alcada.get(Number(t.codigo)) || null, remessa: sits.remessa.get(Number(t.codigo)) || null };
    const item = {
      codigo: helper.verificarCodificarPk(t.codigo), codigo_interno: Number(t.codigo), documento: t.documento || "", parcela: n(t.parcela),
      fornecedor: fornecedor ? (/[\p{L}\p{N}]/u.test(String(fornecedor.fantasia || "")) ? fornecedor.fantasia : fornecedor.nome) : `Fornecedor ${t.fornecedor}`,
      fornecedor_razao: fornecedor ? fornecedor.nome : "", empresa: empresa ? `${t.filial} - ${empresa.nome}` : String(t.filial),
      valor: r2(t.valor), vencimento: t.vencimento || null, nota_fiscal: nf ? (nota && nota.nome ? String(nota.nome) : String(t.chave_mvto)) : null,
      selos: selosDo(t, sit), mudancas: [], ignorados: [], avisos: [], motivo: null, titulo: t,
    };
    // Título inteiro fora
    if (ContasPagarService.baixado(t)) item.motivo = n(t.valor_pago) > 0 && n(t.valor_pago) < n(t.valor) ? "Pago em parte (baixa parcial): estorne a baixa para alterar." : "Já pago: estorne a baixa para alterar.";
    else if (n(t.agrup_destino) > 0) item.motivo = `Agrupado/desmembrado no título ${t.agrup_destino}: altere o título de destino.`;
    if (item.motivo) return item;

    const ignorar = (campo, motivo, permissao) => {
      item.ignorados.push({ campo, rotulo: ROTULOS[campo], motivo, permissao: permissao ? permissao.codigo : undefined });
      if (permissao) faltandoUsadas.set(permissao.codigo, permissao);
    };
    const mudar = (campo, de, para, extra = {}) => item.mudancas.push({ campo, rotulo: ROTULOS[campo], de, para, ...extra });
    const remessa = !!sit.remessa;
    const rateio = n(t.rateios) > 0;
    const MSG_REMESSA = "Em remessa de pagamento (enviado ou agendado no banco)";

    if (alteracoes.tipo_pagamento !== undefined && n(t.tipo_pagamento) !== alteracoes.tipo_pagamento) {
      if (remessa) ignorar("tipo_pagamento", `${MSG_REMESSA}: o tipo não muda; para mudar, cancele o envio em Financeiro > Pagamentos por remessa.`);
      else if (nf && semPermissaoNota.tipo_pagamento) ignorar("tipo_pagamento", "Título gerado por faturamento: falta a permissão 143.05 para alterar o tipo de pagamento.", semPermissaoNota.tipo_pagamento);
      else mudar("tipo_pagamento", rotulo(nomes.tipos, t.tipo_pagamento, "Sem tipo"), novos.tipo_pagamento, { valor: alteracoes.tipo_pagamento });
    }
    if (alteracoes.plano_financeiro !== undefined && n(t.plano_financeiro) !== alteracoes.plano_financeiro) {
      if (rateio) ignorar("plano_financeiro", "Título com rateio: ajuste o plano pelo Ratear (Mais ações).");
      else if (nf && semPermissaoNota.plano_financeiro) ignorar("plano_financeiro", "Título gerado por faturamento: falta a permissão 143.04 para alterar o plano financeiro.", semPermissaoNota.plano_financeiro);
      else mudar("plano_financeiro", rotulo(nomes.planos, t.plano_financeiro, "Sem plano"), novos.plano_financeiro, { valor: alteracoes.plano_financeiro });
    }
    if (alteracoes.centro_custo !== undefined && n(t.centro_custo) !== alteracoes.centro_custo) {
      if (rateio) ignorar("centro_custo", "Título com rateio: ajuste o centro de custo pelo Ratear (Mais ações).");
      else if (alteracoes.centro_custo === 0 && String(empresa && empresa.cc || "").toUpperCase() === "S") ignorar("centro_custo", "A empresa do título exige centro de custo (parâmetro \"Centro de custo obrigatório\"): não pode ficar sem.");
      else mudar("centro_custo", rotulo(nomes.centros, t.centro_custo, "Sem centro de custo"), novos.centro_custo, { valor: alteracoes.centro_custo });
    }
    if (alteracoes.projeto !== undefined) {
      const novoProjeto = n(alteracoes.projeto.id_projeto);
      const novaAtividade = n(alteracoes.projeto.id_atividade);
      if (n(t.id_projeto) !== novoProjeto || n(t.id_atividade) !== novaAtividade) {
        if (rateio) ignorar("projeto", "Título com rateio: ajuste o projeto pelo Ratear (Mais ações).");
        else {
          const de = n(t.id_projeto) ? `${rotulo(nomes.projetos, t.id_projeto, "")}${n(t.id_atividade) ? ` / ${rotulo(nomes.atividades, t.id_atividade, "")}` : ""}` : "Sem projeto";
          mudar("projeto", de, novos.projeto, { valor: alteracoes.projeto });
        }
      }
    }
    if (alteracoes.vencimento !== undefined) {
      const atual = t.vencimento;
      const novo = atual || alteracoes.vencimento.modo === "data" ? novoVencimento(atual, alteracoes.vencimento) : "";
      if (!atual) ignorar("vencimento", "Título sem vencimento: informe o vencimento na edição do título.");
      else if (novo === atual) { /* já está com a data nova */ }
      else if (vencimentos.erro(novo)) ignorar("vencimento", vencimentos.erro(novo));
      else if (remessa) ignorar("vencimento", `${MSG_REMESSA}: o vencimento não muda; para mudar, cancele o envio em Financeiro > Pagamentos por remessa.`);
      else if (nf && semPermissaoNota.vencimento) ignorar("vencimento", "Título gerado por faturamento: falta a permissão 143.03 para alterar o vencimento.", semPermissaoNota.vencimento);
      else if (t.data_lancamento && novo < t.data_lancamento) ignorar("vencimento", `O novo vencimento (${dataBr(novo)}) ficaria antes do lançamento (${dataBr(t.data_lancamento)}).`);
      else {
        mudar("vencimento", dataBr(atual), dataBr(novo), { valor: novo });
        if (novo < dia) item.avisos.push(`O novo vencimento (${dataBr(novo)}) já passou.`);
      }
    }
    // Alçada: plano, centro de custo ou projeto novos reabrem a aprovação (gatilho alcada_ct_pagar_bu)
    if (sit.alcada && SITUACOES_ALCADA.includes(sit.alcada) && item.mudancas.some((m) => ["plano_financeiro", "centro_custo", "projeto"].includes(m.campo))) {
      item.avisos.push("Título na aprovação por alçada: a troca do plano, do centro de custo ou do projeto reabre a aprovação (o título volta a aguardar a cadeia).");
      reabreAlcada += 1;
    }
    return item;
  });

  const alterar = itens.filter((i) => i.mudancas.length);

  // Teto de gastos: os títulos com plano, centro ou projeto novos entram nas dimensões novas (eles mesmos saem do consumido)
  const DIMENSOES = ["plano_financeiro", "centro_custo", "projeto"];
  const doTeto = alterar.filter((i) => i.mudancas.some((m) => DIMENSOES.includes(m.campo)));
  if (doTeto.length) {
    const lancamentos = doTeto.map((i) => {
      const t = i.titulo;
      const valorDe = (c) => (i.mudancas.find((m) => m.campo === c) || {}).valor;
      const proj = valorDe("projeto");
      return tetoGastos.doTitulo({
        centro_custo: valorDe("plano_financeiro") ?? t.plano_financeiro, depart: valorDe("centro_custo") ?? t.centro_custo,
        id_projeto: proj ? proj.id_projeto : t.id_projeto, id_atividade: proj ? proj.id_atividade : t.id_atividade,
        competencia: t.competencia, valor: t.valor,
      });
    });
    const bloqueios = await tetoGastos.conferir(req, lancamentos, { ignorar: doTeto.map((i) => i.codigo_interno), transaction });
    if (bloqueios.length) return { status: 403, message: new tetoGastos.ErroTetoGastos(bloqueios).mensagem, erros: bloqueios, teto_gastos: true };
  }

  const porCampo = Object.fromEntries(CAMPOS.filter((c) => alteracoes[c] !== undefined).map((c) => [c, alterar.filter((i) => i.mudancas.some((m) => m.campo === c)).length]));
  return {
    itens, alterar: alterar.length, ignorados: itens.length - alterar.length, alteracoes, novos, porCampo, reabreAlcada,
    valorTotal: r2(alterar.reduce((s, i) => s + i.valor, 0)),
    permissoesFaltando: [...faltandoUsadas.values()].map((p) => ({ codigo: p.codigo, mensagem: mensagem(p) })),
  };
}

function recusar(res, r) {
  const corpo = { message: r.message };
  if (r.erros) corpo.erros = r.erros;
  if (r.permissao) corpo.permissao = r.permissao;
  if (r.titulos) corpo.titulos = r.titulos;
  if (r.teto_gastos) corpo.teto_gastos = true;
  return res.status(r.status).json(corpo);
}

const publico = ({ codigo_interno, titulo, ...i }) => i;

/** POST /contas_pagar/alteracao_dinamica/previa */
async function previa(req, res) {
  try {
    const corpo = req.body || {};
    const r = await analisar(req, corpo);
    if (r.status) return recusar(res, r);
    const offset = Math.max(Number(corpo.offset) || 0, 0);
    const limit = Number(corpo.limit) === -1 ? LIMITE : Math.min(Math.max(Number(corpo.limit) || 50, 1), LIMITE);
    // Os que mudam primeiro; depois os ignorados
    const ordenados = [...r.itens.filter((i) => i.mudancas.length), ...r.itens.filter((i) => !i.mudancas.length)];
    const lista = corpo.somente === "alterar" ? ordenados.filter((i) => i.mudancas.length) : corpo.somente === "ignorados" ? ordenados.filter((i) => !i.mudancas.length) : ordenados;
    const avisos = [];
    if (r.reabreAlcada) {
      avisos.push(`${r.reabreAlcada === 1 ? "1 título está" : `${r.reabreAlcada} títulos estão`} na aprovação por alçada: a troca do plano, do centro de custo ou do projeto reabre a aprovação e ${r.reabreAlcada === 1 ? "ele volta" : "eles voltam"} a aguardar a cadeia.`);
    }
    res.json({
      total: r.itens.length, alterar: r.alterar, ignorados: r.ignorados, limite: LIMITE, valor_total: r.valorTotal,
      novos: r.novos, por_campo: r.porCampo, permissoes_faltando: r.permissoesFaltando, avisos,
      esperado: r.itens.filter((i) => i.mudancas.length).map((i) => i.codigo),
      itens: lista.slice(offset, offset + limit).map(publico), total_itens: lista.length,
    });
  } catch (erro) {
    console.error("Alteração dinâmica de pagamentos (prévia):", erro);
    res.status(500).json({ message: "Erro ao montar a prévia da alteração." });
  }
}

const paraLog = (t) => ({
  tipo_pagamento: n(t.tipo_pagamento), centro_custo: n(t.plano_financeiro), depart: n(t.centro_custo),
  id_projeto: n(t.id_projeto) || "", id_atividade: n(t.id_atividade) || "", vencimento: t.vencimento || "",
});

/** POST /contas_pagar/alteracao_dinamica */
async function efetivar(req, res) {
  try {
    const corpo = req.body || {};
    if (!Array.isArray(corpo.esperado)) {
      return res.status(422).json({ message: "Faça a prévia antes de gravar: a gravação confere se os títulos continuam como a prévia mostrou.", erros: ["Prévia não informada."] });
    }
    const esperado = new Set(listaCodigos(corpo.esperado));
    let resultado;
    try {
      resultado = await db_financeiro.transaction(async (transaction) => {
        const r = await analisar(req, corpo, transaction);
        if (r.status) throw Object.assign(new Error(r.message), { recusa: r });
        const alterar = r.itens.filter((i) => i.mudancas.length);
        // A situação mudou desde a prévia (outro usuário pagou, agrupou, alterou ou incluiu títulos): nada é gravado
        const agora = new Set(alterar.map((i) => i.codigo_interno));
        const saiu = [...esperado].filter((c) => !agora.has(c));
        const entrou = [...agora].filter((c) => !esperado.has(c));
        if (saiu.length || entrou.length) {
          const porCodigo = new Map(r.itens.map((i) => [i.codigo_interno, i]));
          // Os que saíram da seleção (ex.: "todos os filtrados" sem os pagos): diz o que aconteceu com eles
          const fora = new Map((await lerTitulos(saiu.filter((c) => !porCodigo.has(c)), transaction)).map((t) => [Number(t.codigo), t]));
          const porQue = (c) => {
            const t = fora.get(c);
            if (!t) return "foi excluído";
            if (ContasPagarService.baixado(t)) return "foi pago depois da prévia";
            if (n(t.agrup_destino) > 0) return "foi agrupado em outro título";
            return "não atende mais aos filtros";
          };
          const linhas = [...saiu, ...entrou].slice(0, 20).map((c) => {
            const i = porCodigo.get(c);
            const motivo = !i ? porQue(c) : i.motivo || (i.mudancas.length ? "entrou na seleção depois da prévia" : (i.ignorados[0] && i.ignorados[0].motivo) || "já está com os valores novos");
            return `${c}${i && i.documento ? ` (doc. ${escaparHtml(i.documento)})` : ""}: ${escaparHtml(motivo)}`;
          });
          throw Object.assign(new Error("mudou"), { recusa: { status: 409, message: `Nada foi alterado: ${saiu.length + entrou.length} título(s) mudaram desde a prévia.<br>${linhas.join("<br>")}${saiu.length + entrou.length > 20 ? "<br>…" : ""}<br><br>Refaça a prévia e confira antes de gravar.`, titulos: [...saiu, ...entrou] } });
        }

        const antes = new Map(alterar.map((i) => [i.codigo_interno, i.titulo]));
        for (const i of alterar) {
          const sets = [];
          const repl = { codigo: i.codigo_interno };
          for (const m of i.mudancas) {
            if (m.campo === "tipo_pagamento") { sets.push("TIPO_PAGAMENTO = :tipo"); repl.tipo = m.valor; }
            if (m.campo === "plano_financeiro") { sets.push("CENTRO_CUSTO = :plano"); repl.plano = m.valor; }
            if (m.campo === "centro_custo") { sets.push("DEPART = :centro"); repl.centro = m.valor; }
            if (m.campo === "projeto") { sets.push("ID_PROJETO = :projeto, ID_ATIVIDADE = :atividade"); repl.projeto = m.valor.id_projeto; repl.atividade = m.valor.id_atividade; }
            if (m.campo === "vencimento") { sets.push("VENCIMENTO = :vencimento"); repl.vencimento = m.valor; }
          }
          // Só as colunas alteradas: comprador, acréscimo, aprovação e baixa ficam como estão (a alçada é reaberta pelo gatilho)
          await executar(`UPDATE ${FIN()}.ct_pagar SET ${sets.join(", ")} WHERE CODIGO = :codigo`, repl, transaction);
        }
        return { ...r, alterarItens: alterar, antes };
      });
    } catch (erro) {
      if (erro.recusa) return recusar(res, erro.recusa);
      // Recusa de um gatilho do banco (alçada, remessa): mensagem do próprio gatilho, nada gravado
      const sql = erro && erro.parent && erro.parent.sqlState === "45000" ? erro.parent.sqlMessage : null;
      if (sql) return res.status(409).json({ message: `Nada foi alterado: ${escaparHtml(sql)}`, erros: [sql] });
      throw erro;
    }

    // Auditoria depois do commit: campo a campo por título (aparece no histórico do título e em Parâmetros > Log de usuário)
    const codigos = resultado.alterarItens.map((i) => i.codigo_interno);
    const depois = new Map((await lerTitulos(codigos)).map((t) => [Number(t.codigo), t]));
    const LOG = pagar._cadastro.LOG;
    const rotulos = { ...LOG.rotulos, tipo_pagamento: "Tipo de pagamento", id_atividade: "Atividade" };
    for (const i of resultado.alterarItens) {
      const a = resultado.antes.get(i.codigo_interno);
      const d = depois.get(i.codigo_interno) || a;
      await auditoria.registrar(req, {
        tabela: LOG.tabela, entidade: LOG.entidade, registroId: i.codigo_interno, acao: "A", rotulos,
        antes: paraLog(a), depois: paraLog(d), descricao: `doc. ${i.documento || ""} - alteração dinâmica`.trim(),
      });
    }
    // Resumo no log do desktop, como ele grava nesta rotina
    const campos = Object.entries(resultado.porCampo).filter(([, q]) => q > 0)
      .map(([c, q]) => `${ROTULOS[c].toUpperCase()} = ${String(resultado.novos[c] || "").toUpperCase()} (${q})`);
    await auditoria.logDesktop(req, "5", `CONTAS A PAGAR ALTERAÇÃO DINÂMICA (MaestriaTech) - ${campos.join("; ")} - CODIGOS=${codigos.join(",")}`.slice(0, 5000));

    const alterados = codigos.length;
    res.json({
      message: alterados ? `${alterados} título(s) alterado(s)${resultado.ignorados ? `; ${resultado.ignorados} ignorado(s) (motivos na prévia)` : ""}.` : "Nenhum título precisou ser alterado.",
      alterados, ignorados: resultado.ignorados, total: resultado.itens.length, por_campo: resultado.porCampo, alcada_reaberta: resultado.reabreAlcada,
    });
  } catch (erro) {
    console.error("Alteração dinâmica de pagamentos (efetivar):", erro);
    res.status(500).json({ message: "Erro ao gravar a alteração. Nada foi alterado; tente novamente." });
  }
}

module.exports = { previa, efetivar, LIMITE, _interno: { novoVencimento, lerAlteracoes, selosDo, visiveisPara } };
