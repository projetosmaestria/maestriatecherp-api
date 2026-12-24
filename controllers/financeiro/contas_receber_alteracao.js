const Sequelize = require("sequelize");
const ContasReceber = require("../../models/financeiro/contas_receber");
const db_financeiro = require("../../databases/sq_financeiro");
const helper = require("../../utils/helper.util");
const filiais = require("../../utils/filiais_usuario");
const vencimentos = require("../../utils/vencimento");
const auditoria = require("../../utils/auditoria");
const bancoEmpresa = require("../../utils/banco_empresa");
const modulos = require("../../utils/modulos_cliente");
const comissao = require("../../services/financeiro/baixa/comissao");
const situacoesTitulo = require("../../services/financeiro/titulo_situacoes");
const receber = require("./contas_receber");

/*
 * Financeiro > Contas a receber > Alteração dinâmica (TForm_AlteraTipoRecPag do desktop com Tag = 2,
 * FINANCEIRO/AlteraTipoRecPag.pas; decisões em api/docs/contas_receber_alteracao_dinamica/decisoes.md).
 *
 *   POST /contas_receber/alteracao_dinamica/previa   de → para por título, ignorados com o motivo, selos e avisos
 *   POST /contas_receber/alteracao_dinamica          efetiva numa transação única (tudo ou nada)
 *
 * Corpo:
 *   { selecao: { codigos: [1, 2] } | { filtros: { ...os mesmos parâmetros da listagem GET /contas_receber, inclusive avancado } },
 *     alteracoes: { tipo_recebimento: 12, plano_financeiro: 5, centro_custo: 3 | 0 (limpar), vendedor: 7,
 *                   projeto: { id_projeto: 4, id_atividade: 2 } | { id_projeto: 0 } (limpar),
 *                   vencimento: { modo: "dias" | "meses" | "data", valor: 10 | -5 | "2026-12-10" } },
 *     esperado: [códigos que a prévia mostrou como "alterar"]   (só na efetivação; obrigatório)
 *     offset, limit, somente: "alterar" | "ignorados"            (só na prévia) }
 *
 * Regras (diferente do desktop, que grava um UPDATE só e zera o acréscimo):
 *   - 153.01 para usar; 102.01 e a visibilidade da tela (vendedor/departamento, origem, 142.04) e as empresas liberadas;
 *   - só títulos em aberto: baixados (inclusive parcial), agrupados em outro título e de repasse de projeto ficam
 *     ignorados com o motivo; a situação é lida de novo, com trava das linhas, dentro da transação da gravação e, se
 *     mudou desde a prévia (esperado), responde 409 e nada é gravado;
 *   - título de nota fiscal: vencimento com 141.03, plano com 141.04, tipo com 141.05 e o vendedor só com a 153.02
 *     (sem ela fica fixo, como na edição); a comissão acompanha o vendedor novo (services/financeiro/baixa/comissao.js);
 *   - descontado: tipo, plano e vendedor não mudam; enviado ao banco (bloqueto, remessa ou boleto por API): tipo e
 *     vencimento não mudam; com rateio: plano, centro de custo e projeto não mudam (ajuste pelo Ratear);
 *   - vencimento: título sem vencimento é ignorado; antes do lançamento não muda; antes de hoje só avisa;
 *   - limpar o centro de custo: não vale nas empresas com "Centro de custo obrigatório";
 *   - acréscimo, data atualizada, juros e multa atualizados não são mexidos;
 *   - limite de 500 títulos por vez; auditoria campo a campo por título e um resumo no log do desktop.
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

const CAMINHO_153 = "Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; 153 - Efetuar Alteração Dinâmica";
const PERMISSAO = {
  acessar: { codigo: "153.01", acao: "usar a alteração dinâmica dos recebimentos", funcao: "Acessar" },
  vendedorNota: { codigo: "153.02", acao: "alterar o vendedor de títulos de nota fiscal", funcao: "Alterar vendedor de títulos de nota fiscal" },
};
const mensagem153 = (p) => `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_153} &gt; Marcar ${p.funcao} (${p.codigo})</small>`;
const pode = async (req, codigo) => helper.ehSupervisor(req.supervisor) || !!req.restrito || !!(await helper.verificarPermissao(codigo, req.userId));

const ROTULOS = {
  tipo_recebimento: "Tipo de recebimento", plano_financeiro: "Plano financeiro", centro_custo: "Centro de custo", vendedor: "Vendedor",
  projeto: "Projeto / atividade", vencimento: "Vencimento",
};
// Ordem dos campos na prévia e no resumo
const CAMPOS = ["tipo_recebimento", "plano_financeiro", "centro_custo", "vendedor", "projeto", "vencimento"];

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

  if (temValor(a.tipo_recebimento)) {
    const c = codigoDe(a.tipo_recebimento);
    if (!(c > 0)) problemas.push("Tipo de recebimento inválido.");
    else {
      const [t] = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, ATIVO ativo FROM ${FIN()}.tip_rece WHERE CODIGO = :c`, { c }, transaction);
      if (!t) problemas.push(`Tipo de recebimento ${c} não encontrado.`);
      else if (String(t.ativo || "").toUpperCase() === "N") problemas.push(`O tipo de recebimento ${c} - ${t.nome} está inativo.`);
      else { alteracoes.tipo_recebimento = c; novos.tipo_recebimento = `${t.nome} (${c})`; }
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
  if (temValor(a.vendedor)) {
    const c = codigoDe(a.vendedor);
    if (!(c > 0)) problemas.push("Vendedor inválido (o título precisa de um vendedor).");
    else {
      const [v] = await consultar(`SELECT CODIGO codigo, COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) nome, ATIVO ativo FROM ${PUB()}.cad_vend WHERE CODIGO = :c`, { c }, transaction);
      if (!v) problemas.push(`Vendedor ${c} não encontrado.`);
      else if (String(v.ativo || "").toUpperCase() === "N") problemas.push(`O vendedor ${c} - ${v.nome} está inativo.`);
      else { alteracoes.vendedor = c; novos.vendedor = `${v.nome} (${c})`; }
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
    problemas.push("Escolha ao menos um campo para alterar (tipo de recebimento, plano financeiro, centro de custo, vendedor, projeto ou vencimento).");
  }
  return { problemas, alteracoes, novos };
}

/* ------------------------------------------------------------------ seleção */

const listaCodigos = (lista) => [...new Set((Array.isArray(lista) ? lista : String(lista || "").split(","))
  .map((c) => Number(helper.verificarDecodificarPk(c))).filter((c) => Number.isInteger(c) && c > 0))];

/** Códigos escolhidos: os marcados ou todos os filtrados (mesmos filtros da listagem). Devolve { codigos, total } ou { erro }. */
async function resolverSelecao(req, corpo, acesso) {
  const selecao = (corpo && corpo.selecao) || {};
  if (selecao.filtros && typeof selecao.filtros === "object") {
    const f = await receber.montarFiltros(req, selecao.filtros, acesso);
    if (f.erro) return { erro: f.erro };
    const total = await ContasReceber.count({ where: f.where });
    if (total > LIMITE) return { codigos: [], total };
    const linhas = await ContasReceber.findAll({ where: f.where, attributes: ["codigo"], order: [["codigo", "ASC"]], raw: true });
    return { codigos: linhas.map((l) => Number(l.codigo)), total };
  }
  const codigos = listaCodigos(selecao.codigos);
  return { codigos, total: codigos.length, marcados: true };
}

/** Títulos com tudo o que a análise precisa (dentro da transação, com trava das linhas). */
async function lerTitulos(codigos, transaction) {
  if (!codigos.length) return [];
  const data = (c) => `IF(cr.${c} > '1900-01-01', DATE_FORMAT(cr.${c}, '%Y-%m-%d'), '')`;
  return consultar(`
    SELECT cr.CODIGO codigo, cr.FILIAL filial, TRIM(cr.DOCUMENTO) documento, cr.PARCELA parcela, cr.CLIENTE cliente, cr.VALOR valor,
           cr.VALOR_PAGO valor_pago, ${data("DATA_PGTO")} data_pagamento, ${data("VENCIMENTO")} vencimento, ${data("DATA_LANCAMENTO")} data_lancamento,
           cr.TIPO_RECEBIMENTO tipo_recebimento, cr.CENTRO_CUSTO plano_financeiro, cr.DEPART centro_custo, cr.VENDEDOR vendedor,
           cr.ID_PROJETO id_projeto, cr.ID_ATIVIDADE id_atividade, cr.CHAVE_MVTO chave_mvto, cr.AGRUP_DESTINO agrup_destino,
           cr.CONTA_DESCONTO conta_desconto, cr.REPASSE_FINANCEIRO_PROJETOS_ID repasse, TRIM(cr.NUM_BLOQUETO) num_bloqueto, cr.EM_REMESSA em_remessa,
           IF(IFNULL(TRIM(cr.BOLETO_API_ID), '') <> '' OR cr.DATA_REGISTRO_BOLETO_API IS NOT NULL, 'S', 'N') boleto_api,
           ${data("CARTORIO")} cartorio, ${data("CAUCAO")} caucao, IF(${situacoesTitulo.sqlEmProtesto("cr")}, DATE_FORMAT(cr.DATA_PROTESTO_ENT, '%Y-%m-%d'), '') protesto, ${data("INADIMPLENCIA")} inadimplencia,
           IFNULL(cr.PARCELA_ID, 0) parcela_contrato, cr.ACRESCIMO acrescimo,
           (SELECT COUNT(*) FROM ${FIN()}.ct_rateio ra WHERE ra.RECEBER_ID = cr.CODIGO AND ra.PAGAR_ID = 0 AND IFNULL(ra.ORDEM_COMPRA_ID, 0) = 0) rateios
      FROM ${FIN()}.ct_receb cr
     WHERE cr.CODIGO IN (:codigos)
     ORDER BY cr.VENCIMENTO, cr.CODIGO${transaction ? " FOR UPDATE" : ""}`, { codigos }, transaction);
}

/** Nomes dos valores atuais (órfão: "código N (não encontrado)"). */
async function nomesAtuais(titulos, transaction) {
  const ids = (c) => [...new Set(titulos.map((t) => n(t[c])).filter((v) => v > 0)), -1];
  const [clientes, tipos, planos, centros, vendedores, projetos, atividades, empresas, notas] = await Promise.all([
    consultar(`SELECT CODIGO c, COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) nome, TRIM(APELIDO) apelido FROM ${PUB()}.cad_clie WHERE CODIGO IN (:l)`, { l: ids("cliente") }, transaction),
    consultar(`SELECT CODIGO c, TRIM(NOME) nome FROM ${FIN()}.tip_rece WHERE CODIGO IN (:l)`, { l: ids("tipo_recebimento") }, transaction),
    consultar(`SELECT CODIGO c, TRIM(SUBSTRING_INDEX(NOME, '\\r', 1)) nome FROM ${PRI()}.plano_financeiro WHERE CODIGO IN (:l)`, { l: ids("plano_financeiro") }, transaction),
    consultar(`SELECT CODIGO c, TRIM(NOME) nome FROM ${PRI()}.centro_custo WHERE CODIGO IN (:l)`, { l: ids("centro_custo") }, transaction),
    consultar(`SELECT CODIGO c, COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) nome FROM ${PUB()}.cad_vend WHERE CODIGO IN (:l)`, { l: ids("vendedor") }, transaction),
    consultar(`SELECT ID_PROJETO c, TRIM(DESCRICAO) nome FROM ${PUB()}.projeto WHERE ID_PROJETO IN (:l)`, { l: ids("id_projeto") }, transaction),
    consultar(`SELECT ID_ATIVIDADE c, TRIM(DESCRICAO) nome FROM ${PUB()}.projeto_atividades WHERE ID_ATIVIDADE IN (:l)`, { l: ids("id_atividade") }, transaction).catch(() => []),
    consultar(`SELECT FILIAL c, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(NOME_REDUZ)) nome, CENTRO_CUSTO_OBRIGATORIO cc FROM ${PRI()}.empresas WHERE FILIAL IN (:l)`, { l: ids("filial") }, transaction),
    consultar(`SELECT nf.CODIGO c, nf.NUMERO_NF nome FROM ${PRI()}.cad_nf nf WHERE nf.CODIGO IN (:l)`, { l: ids("chave_mvto") }, transaction),
  ]);
  const mapa = (l) => new Map(l.map((x) => [Number(x.c), x]));
  return { clientes: mapa(clientes), tipos: mapa(tipos), planos: mapa(planos), centros: mapa(centros), vendedores: mapa(vendedores),
    projetos: mapa(projetos), atividades: mapa(atividades), empresas: mapa(empresas), notas: mapa(notas) };
}

const rotulo = (mapa, codigo, vazio) => {
  const c = n(codigo);
  if (!c) return vazio;
  const x = mapa.get(c);
  return x ? `${x.nome} (${c})` : `código ${c} (não encontrado)`;
};

const enviadoAoBanco = (t) => !!String(t.num_bloqueto || "").trim() || t.em_remessa === "S" || t.boleto_api === "S";

/** Selos da prévia: cartório, caução, protesto, perdido, contrato, enviado ao banco, descontado, nota fiscal e rateio. */
function selosDo(t) {
  const s = [];
  if (n(t.chave_mvto) > 0) s.push("nota_fiscal");
  if (enviadoAoBanco(t)) s.push("enviado_banco");
  if (n(t.conta_desconto) > 0) s.push("descontado");
  if (n(t.rateios) > 0) s.push("rateio");
  if (t.cartorio) s.push("cartorio");
  if (t.caucao) s.push("caucao");
  if (t.protesto) s.push("protesto");
  if (t.inadimplencia) s.push("perdido");
  if (n(t.parcela_contrato) > 0) s.push("contrato");
  return s;
}

/**
 * Monta a prévia (e a efetivação, dentro da transação). Devolve { status, message, erros } em caso de recusa ou
 * { itens, alterar, ignorados, alteracoes, novos, porCampo, valorTotal, permissoesFaltando, comissaoParametros }.
 */
async function analisar(req, corpo, transaction) {
  if (!(await pode(req, PERMISSAO.acessar.codigo))) return { status: 403, message: mensagem153(PERMISSAO.acessar), permissao: PERMISSAO.acessar.codigo };
  const acesso = await receber.acessoRecebimentos(req);
  if (!acesso.permitido) return { status: 403, message: receber.avisoPermissao("consultar o contas a receber", receber.PERMISSAO.consultar), permissao: "102.01" };

  const { problemas, alteracoes, novos } = await lerAlteracoes(corpo, transaction);
  if (problemas.length) return { status: 422, message: `Corrija o pedido:<br>- ${problemas.join("<br>- ")}`, erros: problemas };

  const selecao = await resolverSelecao(req, corpo, acesso);
  if (selecao.erro) return { status: selecao.erro.status, message: selecao.erro.message, erros: selecao.erro.erros };
  if (selecao.total > LIMITE || selecao.codigos.length > LIMITE) {
    const msg = `A alteração dinâmica atende até ${LIMITE} títulos por vez e a seleção tem ${selecao.total.toLocaleString("pt-BR")}. Refine os filtros (por exemplo, por empresa, cliente, vendedor ou período) e faça em mais de uma etapa.`;
    return { status: 422, message: msg, erros: [msg] };
  }
  if (!selecao.codigos.length) {
    const msg = selecao.marcados ? "Marque ao menos um título ou escolha \"todos os filtrados\"." : "Nenhum título atende aos filtros.";
    return { status: 422, message: msg, erros: [msg] };
  }

  // Visibilidade da tela e empresas liberadas: o que o usuário não vê responde 404 (como a leitura e a exclusão)
  const titulos = await lerTitulos(selecao.codigos, transaction);
  const permitidas = await filiais.permitidas(req);
  // (com a 142.04 os baixados somem da tela; aqui entram como ignorados, para a gravação responder 409 se um foi baixado depois da prévia)
  const regra = { ...acesso, ocultarBaixados: false };
  const visiveis = titulos.filter((t) => (permitidas === null || permitidas.includes(n(t.filial))) && receber.tituloLiberado(regra, t));
  const faltando = selecao.codigos.filter((c) => !visiveis.some((t) => Number(t.codigo) === c));
  if (faltando.length) {
    const msg = `Título(s) não encontrado(s): ${faltando.slice(0, 20).join(", ")}${faltando.length > 20 ? "…" : ""}. Eles podem ter sido excluídos ou não estão liberados para você; atualize a lista.`;
    return { status: 404, message: msg, erros: [msg] };
  }

  // Permissões que limitam os campos dos títulos de nota fiscal (141) e o vendedor deles (153.02)
  const PF = receber.PERMISSAO_FATURAMENTO;
  const [p14103, p14104, p14105, p15302] = await Promise.all([PF.vencimento, PF.plano_financeiro, PF.tipo_recebimento, PERMISSAO.vendedorNota]
    .map((p) => pode(req, p.codigo)));
  const semPermissaoNota = { vencimento: !p14103 && PF.vencimento, plano_financeiro: !p14104 && PF.plano_financeiro, tipo_recebimento: !p14105 && PF.tipo_recebimento };
  const faltandoUsadas = new Map();
  const nomes = await nomesAtuais(visiveis, transaction);
  const hoje = receber.hoje();

  // Comissão: só importa quando o vendedor muda
  let comissaoParametros = null;
  let comissoes = [];
  if (alteracoes.vendedor !== undefined) {
    comissaoParametros = await comissao.parametros(transaction);
    comissoes = await comissao.comissoesDosTitulos(transaction, visiveis.map((t) => Number(t.codigo)));
  }

  const itens = visiveis.map((t) => {
    const nf = n(t.chave_mvto) > 0;
    const cliente = nomes.clientes.get(n(t.cliente));
    const empresa = nomes.empresas.get(n(t.filial));
    const nota = nomes.notas.get(n(t.chave_mvto));
    const item = {
      codigo: helper.verificarCodificarPk(t.codigo), codigo_interno: Number(t.codigo), documento: t.documento || "", parcela: n(t.parcela),
      cliente: cliente ? (/[\p{L}\p{N}]/u.test(String(cliente.apelido || "")) ? cliente.apelido : cliente.nome) : `Cliente ${t.cliente}`,
      cliente_razao: cliente ? cliente.nome : "", empresa: empresa ? `${t.filial} - ${empresa.nome}` : String(t.filial),
      valor: r2(t.valor), vencimento: t.vencimento || null, nota_fiscal: nf ? (nota && nota.nome ? String(nota.nome) : String(t.chave_mvto)) : null,
      selos: selosDo(t), mudancas: [], ignorados: [], avisos: [], motivo: null,
    };
    // Título inteiro fora
    if (receber.baixado(t)) item.motivo = n(t.valor_pago) > 0 && n(t.valor_pago) < n(t.valor) ? "Recebido em parte (baixa parcial): estorne a baixa para alterar." : "Já recebido: estorne a baixa para alterar.";
    else if (n(t.agrup_destino) > 0) item.motivo = `Agrupado/desmembrado no título ${t.agrup_destino}: altere o título de destino.`;
    else if (n(t.repasse) > 0) item.motivo = "Vinculado a um repasse financeiro de projeto: não é alterado.";
    if (item.motivo) return item;

    const ignorar = (campo, motivo, permissao) => {
      item.ignorados.push({ campo, rotulo: ROTULOS[campo], motivo, permissao: permissao ? permissao.codigo : undefined });
      if (permissao) faltandoUsadas.set(permissao.codigo, permissao);
    };
    const mudar = (campo, de, para, extra = {}) => item.mudancas.push({ campo, rotulo: ROTULOS[campo], de, para, ...extra });
    const descontado = n(t.conta_desconto) > 0;
    const banco = enviadoAoBanco(t);
    const rateio = n(t.rateios) > 0;

    if (alteracoes.tipo_recebimento !== undefined && n(t.tipo_recebimento) !== alteracoes.tipo_recebimento) {
      if (banco) ignorar("tipo_recebimento", "Enviado ao banco (bloqueto, remessa ou boleto registrado): o tipo não muda na alteração dinâmica. Para trocar, edite o título (com boleto registrado, a troca pede ao banco a baixa do boleto) ou dê a instrução de alteração na cobrança.");
      else if (descontado) ignorar("tipo_recebimento", "Título descontado no banco: o tipo não muda.");
      else if (nf && semPermissaoNota.tipo_recebimento) ignorar("tipo_recebimento", "Título de nota fiscal: falta a permissão 141.05 para alterar o tipo de recebimento.", semPermissaoNota.tipo_recebimento);
      else mudar("tipo_recebimento", rotulo(nomes.tipos, t.tipo_recebimento, "Sem tipo"), novos.tipo_recebimento, { valor: alteracoes.tipo_recebimento });
    }
    if (alteracoes.plano_financeiro !== undefined && n(t.plano_financeiro) !== alteracoes.plano_financeiro) {
      if (descontado) ignorar("plano_financeiro", "Título descontado no banco: o plano financeiro não muda.");
      else if (rateio) ignorar("plano_financeiro", "Título com rateio: ajuste o plano pelo Ratear (Mais ações).");
      else if (nf && semPermissaoNota.plano_financeiro) ignorar("plano_financeiro", "Título de nota fiscal: falta a permissão 141.04 para alterar o plano financeiro.", semPermissaoNota.plano_financeiro);
      else mudar("plano_financeiro", rotulo(nomes.planos, t.plano_financeiro, "Sem plano"), novos.plano_financeiro, { valor: alteracoes.plano_financeiro });
    }
    if (alteracoes.centro_custo !== undefined && n(t.centro_custo) !== alteracoes.centro_custo) {
      if (rateio) ignorar("centro_custo", "Título com rateio: ajuste o centro de custo pelo Ratear (Mais ações).");
      else if (alteracoes.centro_custo === 0 && String(empresa && empresa.cc || "").toUpperCase() === "S") ignorar("centro_custo", "A empresa do título exige centro de custo (parâmetro \"Centro de custo obrigatório\"): não pode ficar sem.");
      else mudar("centro_custo", rotulo(nomes.centros, t.centro_custo, "Sem centro de custo"), novos.centro_custo, { valor: alteracoes.centro_custo });
    }
    if (alteracoes.vendedor !== undefined && n(t.vendedor) !== alteracoes.vendedor) {
      if (descontado) ignorar("vendedor", "Título descontado no banco: o vendedor não muda.");
      else if (nf && !p15302) ignorar("vendedor", "Título de nota fiscal: o vendedor vem da nota e só muda com a permissão 153.02.", PERMISSAO.vendedorNota);
      else {
        const troca = comissao.analisarTrocaVendedor({ linhas: comissoes, titulo: t.codigo, de: t.vendedor, para: alteracoes.vendedor, tipo: comissaoParametros && comissaoParametros.tipo });
        if (troca.bloqueio) ignorar("vendedor", `Comissão: ${troca.bloqueio}.`);
        else {
          mudar("vendedor", rotulo(nomes.vendedores, t.vendedor, "Sem vendedor"), novos.vendedor, { valor: alteracoes.vendedor, comissao: troca.mover.length ? r2(troca.valor) : 0 });
          if (troca.mover.length) item.avisos.push(`A comissão deste título (R$ ${r2(troca.valor).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}) passa para o vendedor novo.`);
          if (troca.aviso) item.avisos.push(`Comissão: ${troca.aviso}.`);
        }
      }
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
      else if (banco) ignorar("vencimento", "Enviado ao banco (bloqueto, remessa ou boleto registrado): o vencimento não muda; para mudar, dê a instrução de prorrogação na cobrança.");
      else if (nf && semPermissaoNota.vencimento) ignorar("vencimento", "Título de nota fiscal: falta a permissão 141.03 para alterar o vencimento.", semPermissaoNota.vencimento);
      else if (t.data_lancamento && novo < t.data_lancamento) ignorar("vencimento", `O novo vencimento (${dataBr(novo)}) ficaria antes do lançamento (${dataBr(t.data_lancamento)}).`);
      else {
        mudar("vencimento", dataBr(atual), dataBr(novo), { valor: novo });
        if (novo < hoje) item.avisos.push(`O novo vencimento (${dataBr(novo)}) já passou.`);
      }
    }
    return item;
  });

  const alterar = itens.filter((i) => i.mudancas.length);
  const porCampo = Object.fromEntries(CAMPOS.filter((c) => alteracoes[c] !== undefined).map((c) => [c, alterar.filter((i) => i.mudancas.some((m) => m.campo === c)).length]));
  return {
    itens, alterar: alterar.length, ignorados: itens.length - alterar.length, alteracoes, novos, porCampo,
    valorTotal: r2(alterar.reduce((s, i) => s + i.valor, 0)),
    permissoesFaltando: [...faltandoUsadas.values()].map((p) => ({
      codigo: p.codigo,
      mensagem: p.codigo === PERMISSAO.vendedorNota.codigo ? mensagem153(p) : receber.avisoPermissao(`alterar este campo em títulos gerados por faturamento`, p),
    })),
    comissaoParametros,
  };
}

function recusar(res, r) {
  const corpo = { message: r.message };
  if (r.erros) corpo.erros = r.erros;
  if (r.permissao) corpo.permissao = r.permissao;
  if (r.titulos) corpo.titulos = r.titulos;
  return res.status(r.status).json(corpo);
}

/** POST /contas_receber/alteracao_dinamica/previa */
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
    if (r.alteracoes.vendedor !== undefined && r.comissaoParametros && r.comissaoParametros.tipo === "F") {
      avisos.push("A comissão desta empresa é calculada pela nota inteira (por faturamento): ao trocar o vendedor do título, a comissão continua com o vendedor da nota.");
    }
    res.json({
      total: r.itens.length, alterar: r.alterar, ignorados: r.ignorados, limite: LIMITE, valor_total: r.valorTotal,
      novos: r.novos, por_campo: r.porCampo, permissoes_faltando: r.permissoesFaltando, avisos,
      esperado: r.itens.filter((i) => i.mudancas.length).map((i) => i.codigo),
      itens: lista.slice(offset, offset + limit).map(({ codigo_interno, ...i }) => i), total_itens: lista.length,
    });
  } catch (erro) {
    console.error("Alteração dinâmica de recebimentos (prévia):", erro);
    res.status(500).json({ message: "Erro ao montar a prévia da alteração." });
  }
}

const paraLog = (t) => ({
  tipo_recebimento: n(t.tipo_recebimento), plano_financeiro: n(t.plano_financeiro), centro_custo: n(t.centro_custo), vendedor: n(t.vendedor),
  id_projeto: n(t.id_projeto) || "", id_atividade: n(t.id_atividade) || "", vencimento: t.vencimento || "", comissao_vendedor: t.comissao_vendedor ?? "",
});

/** POST /contas_receber/alteracao_dinamica */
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
        // A situação mudou desde a prévia (outro usuário baixou, agrupou, alterou ou incluiu títulos): nada é gravado
        const agora = new Set(alterar.map((i) => i.codigo_interno));
        const saiu = [...esperado].filter((c) => !agora.has(c));
        const entrou = [...agora].filter((c) => !esperado.has(c));
        if (saiu.length || entrou.length) {
          const porCodigo = new Map(r.itens.map((i) => [i.codigo_interno, i]));
          // Os que saíram da seleção (ex.: "todos os filtrados" sem os recebidos): diz o que aconteceu com eles
          const fora = new Map((await lerTitulos(saiu.filter((c) => !porCodigo.has(c)), transaction)).map((t) => [Number(t.codigo), t]));
          const porQue = (c) => {
            const t = fora.get(c);
            if (!t) return "foi excluído";
            if (receber.baixado(t)) return "foi recebido depois da prévia";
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

        const antes = new Map((await lerTitulos(alterar.map((i) => i.codigo_interno), transaction)).map((t) => [Number(t.codigo), t]));
        let comissoesMovidas = 0;
        for (const i of alterar) {
          const sets = [];
          const repl = { codigo: i.codigo_interno };
          for (const m of i.mudancas) {
            if (m.campo === "tipo_recebimento") { sets.push("TIPO_RECEBIMENTO = :tipo"); repl.tipo = m.valor; }
            if (m.campo === "plano_financeiro") { sets.push("CENTRO_CUSTO = :plano"); repl.plano = m.valor; }
            if (m.campo === "centro_custo") { sets.push("DEPART = :centro"); repl.centro = m.valor; }
            if (m.campo === "vendedor") { sets.push("VENDEDOR = :vendedor"); repl.vendedor = m.valor; }
            if (m.campo === "projeto") { sets.push("ID_PROJETO = :projeto, ID_ATIVIDADE = :atividade"); repl.projeto = m.valor.id_projeto; repl.atividade = m.valor.id_atividade; }
            if (m.campo === "vencimento") { sets.push("VENCIMENTO = :vencimento"); repl.vencimento = m.valor; }
          }
          // Só as colunas alteradas: acréscimo, data atualizada, remessa e baixa ficam como estão
          await executar(`UPDATE ${FIN()}.ct_receb SET ${sets.join(", ")} WHERE CODIGO = :codigo`, repl, transaction);
          const vend = i.mudancas.find((m) => m.campo === "vendedor");
          if (vend && vend.comissao) {
            const t = antes.get(i.codigo_interno);
            comissoesMovidas += await comissao.transferirVendedor(transaction, { codigo: i.codigo_interno, de: t.vendedor, para: vend.valor });
            t.comissao_movida = true;
          }
        }
        return { ...r, alterarItens: alterar, antes, comissoesMovidas };
      });
    } catch (erro) {
      if (erro.recusa) return recusar(res, erro.recusa);
      throw erro;
    }

    // Auditoria depois do commit: campo a campo por título (aparece no histórico do título e em Parâmetros > Log de usuário)
    const codigos = resultado.alterarItens.map((i) => i.codigo_interno);
    const depois = new Map((await lerTitulos(codigos)).map((t) => [Number(t.codigo), t]));
    const rotulos = { ...receber.LOG.rotulos, comissao_vendedor: "Vendedor da comissão" };
    for (const i of resultado.alterarItens) {
      const a = resultado.antes.get(i.codigo_interno);
      const d = depois.get(i.codigo_interno) || a;
      const antesLog = paraLog({ ...a, comissao_vendedor: a.comissao_movida ? n(a.vendedor) : "" });
      const depoisLog = paraLog({ ...d, comissao_vendedor: a.comissao_movida ? n(d.vendedor) : "" });
      await auditoria.registrar(req, {
        tabela: receber.LOG.tabela, entidade: receber.LOG.entidade, registroId: i.codigo_interno, acao: "A", rotulos,
        antes: antesLog, depois: depoisLog, descricao: `doc. ${i.documento || ""} - alteração dinâmica`.trim(),
      });
    }
    // Resumo no log do desktop, como ele grava nesta rotina
    const campos = Object.entries(resultado.porCampo).filter(([, q]) => q > 0)
      .map(([c, q]) => `${ROTULOS[c].toUpperCase()} = ${String(resultado.novos[c] || "").toUpperCase()} (${q})`);
    await auditoria.logDesktop(req, "5", `CONTAS A RECEBER ALTERAÇÃO DINÂMICA (MaestriaTech) - ${campos.join("; ")}${resultado.comissoesMovidas ? `; COMISSÕES TRANSFERIDAS = ${resultado.comissoesMovidas}` : ""} - CODIGOS=${codigos.join(",")}`.slice(0, 5000));

    const alterados = codigos.length;
    res.json({
      message: alterados ? `${alterados} título(s) alterado(s)${resultado.ignorados ? `; ${resultado.ignorados} ignorado(s) (motivos na prévia)` : ""}.` : "Nenhum título precisou ser alterado.",
      alterados, ignorados: resultado.ignorados, total: resultado.itens.length, por_campo: resultado.porCampo, comissoes_transferidas: resultado.comissoesMovidas,
    });
  } catch (erro) {
    console.error("Alteração dinâmica de recebimentos (efetivar):", erro);
    res.status(500).json({ message: "Erro ao gravar a alteração. Nada foi alterado; tente novamente." });
  }
}

module.exports = { previa, efetivar, LIMITE, _interno: { novoVencimento, lerAlteracoes, selosDo, enviadoAoBanco } };
