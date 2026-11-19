const { QueryTypes } = require("sequelize");
const dbPrincipal = require("../../databases/sq_principal");
const helper = require("../../utils/helper.util");
const bancoEmpresa = require("../../utils/banco_empresa");
const filiais = require("../../utils/filiais_usuario");
const auditoria = require("../../utils/auditoria");
const { compilar, sqlComValores, ErroFiltro } = require("../../utils/filtro_avancado");
const colunasGrid = require("../../utils/colunas_grid");
const estoque = require("../../services/estoque/movimento");
const filtros = require("./lote_montagem_filtros");

/*
 * Compras e Estoque > Lotes de montagem (desktop VENDAS/forms_consulta/u_consultaLoteMontagem.pas e VENDAS/CadLote.pas).
 * Cabeçalho em principal.cad_lote (ORIGEM = setor de origem; 0 = lote automático do faturamento), produtos a montar em
 * pro_lote (QTDE e PRODUZIDO), composição de cada produto em comp_lote (QUANTIDADE total, QTDE_SEPARADA, QTDE_MONTADA),
 * responsáveis em resp_lote e os lotes/séries em lotes_series_lote / lotes_series_comp_lote (só pela rotina de estoque).
 *
 *   GET    /lote_montagem                 listagem (063.01): texto, situacao (A | F | vazio = todos), setor, empresa, produto,
 *                                         responsavel, usuario, tipo_data (abertura | finalizacao), data_inicial, data_final,
 *                                         codigos, avancado, colunas, ordem, offset, limit (-1 = todos), somente_total=1
 *   GET    /lote_montagem/filtros         catálogo do filtro avançado (063.01)
 *   GET    /lote_montagem/setores         setores das empresas liberadas (com o ativo e a empresa)
 *   GET    /lote_montagem/produtos?produtos=1,2&setor=&pedidos=pedido:sequencia,...   dados dos produtos do formulário, a
 *                                         composição da engenharia e a personalizada dos itens de pedido (comp_orca), por unidade
 *   GET    /lote_montagem/:id             lote completo (063.01): produtos, composição, responsáveis, movimentos e pedidos;
 *                                         /:id/resumo igual (prévia da listagem)
 *   GET    /lote_montagem/:id/relatorio?codigos=1,2   ficha do lote (063.05; custos com 063.09)
 *   POST   /lote_montagem                 novo (063.02) numa única transação: { data_abertura, hora_abertura, setor,
 *                                         responsaveis: [cod], produtos: [{ produto, quantidade, pedido, sequencia,
 *                                         observacao, composicao: [{ subproduto, quantidade }] }] }
 *   PUT    /lote_montagem/:id             alterar lote aberto (063.03); produtos com "item" mantêm o número do item
 *   DELETE /lote_montagem/1,2,3           excluir (063.04): tudo ou nada, só aberto e sem produção (409 com os bloqueados)
 *   POST   /lote_montagem/:id/efetivar    finalizar (063.07): movimenta o estoque pela rotina única
 *   POST   /lote_montagem/:id/reabrir     reabrir (063.08): só desfaz a finalização, sem estornar o estoque
 *
 * Regras (desktop + decisões de 18/11/2026): alterar só lote aberto; data/hora de abertura só com a 063.11 (sem ela vale
 * a data e a hora de agora, como o desktop); o setor é obrigatório, ativo e de empresa liberada; produto ativo,
 * quantidade > 0 com as casas de DECIMAL_PROD_QTDE da empresa do setor; sem composição informada, a personalizada do
 * item do pedido de venda (comp_orca, quando há pedido e sequência) ou a da engenharia (com_prod) × quantidade; com SEPAR_AUTO_PROD = 'S' na empresa do setor, a composição que não controla lote/série
 * nasce separada (como CadLote.pas). Item com produção, componente montado ou lote/série separado não muda (só a
 * observação) nem sai do lote. Excluir apaga os filhos na mesma transação (os lotes/séries pela rotina de estoque).
 * Visibilidade: pela empresa do setor de origem (Colaboradores > Liberação de filial); lote sem setor é visível a todos.
 */

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Montagem > 063 - Lotes de montagem
const P = {
  CONSULTAR: "063.01", NOVO: "063.02", ALTERAR: "063.03", EXCLUIR: "063.04", RELATORIOS: "063.05", FINALIZAR: "063.07",
  REABRIR: "063.08", CUSTOS: "063.09", DATA_ABERTURA: "063.11",
};
const NOMES_PERMISSAO = {
  "063.01": "Consultar", "063.02": "Novo", "063.03": "Alterar", "063.04": "Excluir", "063.05": "Relatórios", "063.07": "Finalizar lote",
  "063.08": "Reabrir lote", "063.09": "Visualizar custos nos relatórios", "063.11": "Alterar data de abertura do lote",
};
const CAMINHO_PERMISSAO = "Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Montagem &gt; 063 - Lotes de montagem";
const caminho = (codigo) => `<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; ${NOMES_PERMISSAO[codigo] || ""} (${codigo})</small>`;

const PRI = () => bancoEmpresa.banco("principal");
const PUB = () => bancoEmpresa.banco("publico");
const consultar = (sql, replacements = {}, transaction) => dbPrincipal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const numero = (v) => Number(v) || 0;
const n7 = (v) => Math.round(numero(v) * 1e7) / 1e7;
const texto = (v) => String(v ?? "").trim();
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) && !Number.isNaN(Date.parse(v)) ? String(v) : "");
const horaValida = (v) => (/^\d{2}:\d{2}(:\d{2})?$/.test(String(v || "")) ? (String(v).length === 5 ? `${v}:00` : String(v)) : "");
const qtd = (v) => numero(v).toLocaleString("pt-BR", { maximumFractionDigits: 7 });
const pk = (v) => numero(helper.verificarDecodificarPk(v));
const escLike = (t) => `%${String(t).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const p2 = (n) => String(n).padStart(2, "0");
const agora = () => {
  const d = new Date();
  return { dia: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`, hora: `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}` };
};
const dataBr = (d) => (/^\d{4}-\d{2}-\d{2}/.test(String(d || "")) ? `${String(d).slice(8, 10)}/${String(d).slice(5, 7)}/${String(d).slice(0, 4)}` : "");
const MAX_PRODUTOS = 500;

class ErroLote extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

const tem = (req, codigo) => helper.verificarPermissao(codigo, req.userId);

async function exigir(req, res, codigo, acao) {
  if (await tem(req, codigo)) return true;
  res.status(403).json({ message: `Você não tem permissão para ${acao}.${caminho(codigo)}`, permissao: codigo });
  return false;
}

function responderErro(res, e, contexto) {
  if (e instanceof ErroLote) return res.status(e.status).json({ message: e.message, ...e.extra });
  if (e instanceof ErroFiltro) return res.status(422).json({ message: e.message, erros: [e.message] });
  if (estoque.responderErro(res, e)) return;
  console.error(`[lote_montagem] ${contexto}:`, e);
  return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/* ------------------------------------------------------------------ apoio */

/** Visibilidade: empresa do setor de origem liberada; lote sem setor (automático do faturamento) visível a todos. */
async function condicaoVisivel(req) {
  const lista = await filiais.permitidas(req);
  if (lista === null) return "";
  return lista.length ? ` AND (l.ORIGEM = 0 OR s.FILIAL IN (${lista.join(",")}))` : " AND l.ORIGEM = 0";
}

async function setoresDoUsuario(req) {
  const cond = await filiais.condicao(req, "s.FILIAL");
  return consultar(`SELECT s.CODIGO codigo, TRIM(s.NOME) nome, s.FILIAL filial, IF(s.ATIVO = 'N', 'N', 'S') ativo FROM ${PRI()}.setores s WHERE 1 = 1${cond} ORDER BY s.NOME`);
}

/** Parâmetros da empresa do setor que a tela usa (casas da quantidade e separação automática da produção). */
async function parametrosEmpresa(filial, transaction) {
  const [e] = await consultar(`SELECT DECIMAL_PROD_QTDE casas, SEPAR_AUTO_PROD separar FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial: numero(filial) }, transaction).catch(() => []);
  const casas = e && e.casas !== null && e.casas !== undefined ? Math.min(Math.max(numero(e.casas), 0), 7) : 7;
  return { casas, separarAuto: !!e && texto(e.separar).toUpperCase() === "S" };
}

const casasDe = (n) => { const s = String(n); return s.includes("e-") ? 8 : s.includes(".") ? s.split(".")[1].length : 0; };

/** Produtos (cadastro) com a unidade base e o lote/série. */
async function lerProdutos(ids, transaction) {
  const lista = [...new Set(ids.map(numero).filter(Boolean))];
  if (!lista.length) return new Map();
  const linhas = await consultar(`SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, TRIM(IFNULL(p.NUM_ORIGINAL, '')) referencia, IF(p.ATIVO = 'N', 'N', 'S') ativo,
      IF(UPPER(p.CONTR_LOTE_SERIE) = 'S', 'S', 'N') controla_lote, p.CUSTO_MEDIO custo_medio,
      (SELECT TRIM(u.SIGLA) FROM ${PUB()}.unid_prod u WHERE u.PRODUTO = p.CODIGO ORDER BY (ROUND(u.FATOR_QTDE, 6) = 1 AND ROUND(u.FATOR_VAL, 6) = 1) DESC, (u.PADR_ENT = 'S') DESC, u.ITEM LIMIT 1) unidade,
      (SELECT IF(u2.FRACIONAVEL = 'N', 'N', 'S') FROM ${PUB()}.unid_prod u2 WHERE u2.PRODUTO = p.CODIGO ORDER BY (ROUND(u2.FATOR_QTDE, 6) = 1 AND ROUND(u2.FATOR_VAL, 6) = 1) DESC, (u2.PADR_ENT = 'S') DESC, u2.ITEM LIMIT 1) fracionavel
    FROM ${PUB()}.cad_prod p WHERE p.CODIGO IN (:lista)`, { lista }, transaction);
  return new Map(linhas.map((p) => [numero(p.codigo), { ...p, codigo: numero(p.codigo), unidade: p.unidade || "UN", fracionavel: p.fracionavel || "S", custo_medio: numero(p.custo_medio) }]));
}

/** Composição da engenharia (com_prod) por unidade do produto montado. */
async function engenharia(ids, transaction) {
  const lista = [...new Set(ids.map(numero).filter(Boolean))];
  if (!lista.length) return new Map();
  const linhas = await consultar(`SELECT c.PRODUTO produto, c.SEQ seq, c.SUBPRODUTO subproduto, c.QUANTIDADE quantidade FROM ${PUB()}.com_prod c
    WHERE c.PRODUTO IN (:lista) ORDER BY c.PRODUTO, c.SEQ`, { lista }, transaction);
  const mapa = new Map(lista.map((p) => [p, []]));
  for (const l of linhas) mapa.get(numero(l.produto)).push({ subproduto: numero(l.subproduto), quantidade: n7(l.quantidade) });
  return mapa;
}

/**
 * Composição personalizada dos itens de pedido de venda (comp_orca), por UNIDADE do produto montado:
 * Map("pedido:sequencia" => { produto, componentes: [{ subproduto, quantidade }] }). Só os itens com pedido e sequência.
 * comp_orca.QUANTIDADE é o total do item (QUANTIDADE × FATOR_QTDE do pro_orca), como o desktop a lê (funSubEmPed,
 * PedVendaSubProd): por unidade = QUANTIDADE ÷ (quantidade do item × fator). Item sem comp_orca fica fora do mapa (vale
 * a engenharia); o produto do item vem junto para conferir o que a tela mandou.
 */
async function composicaoDoPedido(pares, transaction) {
  const validos = (pares || []).map((p) => ({ pedido: numero(p.pedido), sequencia: numero(p.sequencia) })).filter((p) => p.pedido > 0 && p.sequencia > 0);
  if (!validos.length) return new Map();
  const quero = new Set(validos.map((p) => `${p.pedido}:${p.sequencia}`));
  const pedidos = [...new Set(validos.map((p) => p.pedido))];
  const [itens, comp] = await Promise.all([
    consultar(`SELECT po.ORCAMENTO pedido, po.SEQUENCIA sequencia, po.PRODUTO produto FROM ${PRI()}.pro_orca po WHERE po.ORCAMENTO IN (:pedidos)`, { pedidos }, transaction),
    consultar(`SELECT co.ORCAMENTO pedido, co.SEQUENCIA sequencia, co.SEQ seq, co.SUBPRODUTO subproduto, co.QUANTIDADE quantidade,
        po.QUANTIDADE * IF(po.FATOR_QTDE > 0, po.FATOR_QTDE, 1) total_item
      FROM ${PRI()}.comp_orca co JOIN ${PRI()}.pro_orca po ON po.ORCAMENTO = co.ORCAMENTO AND po.SEQUENCIA = co.SEQUENCIA
      WHERE co.ORCAMENTO IN (:pedidos) AND co.SUBPRODUTO > 0 ORDER BY co.ORCAMENTO, co.SEQUENCIA, co.SEQ`, { pedidos }, transaction),
  ]);
  const mapa = new Map();
  for (const i of itens) {
    const k = `${numero(i.pedido)}:${numero(i.sequencia)}`;
    if (quero.has(k)) mapa.set(k, { produto: numero(i.produto), componentes: [] });
  }
  for (const c of comp) {
    const item = mapa.get(`${numero(c.pedido)}:${numero(c.sequencia)}`);
    if (!item) continue;
    const total = numero(c.total_item);
    item.componentes.push({ subproduto: numero(c.subproduto), quantidade: total > 0 ? numero(c.quantidade) / total : numero(c.quantidade) });
  }
  return mapa;
}

/* ------------------------------------------------------------------ listagem */

const FROM = () => `FROM ${PRI()}.cad_lote l
  LEFT JOIN ${PRI()}.setores s ON s.CODIGO = l.ORIGEM AND l.ORIGEM > 0
  LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = l.USUARIO`;

async function condicoes(req, q, permitido) {
  const where = ["1 = 1"];
  const repl = {};
  const palavras = texto(q.texto).split(/\s+/).filter(Boolean).slice(0, 8);
  palavras.forEach((t, i) => {
    repl[`t${i}`] = escLike(t);
    const ou = [`v.NOME LIKE :t${i}`, `v.APELIDO LIKE :t${i}`, `s.NOME LIKE :t${i}`,
      `EXISTS (SELECT 1 FROM ${PRI()}.pro_lote pt JOIN ${PUB()}.cad_prod ct ON ct.CODIGO = pt.PRODUTO WHERE pt.LOTE = l.CODIGO AND (ct.DESCRICAO LIKE :t${i} OR ct.NUM_ORIGINAL LIKE :t${i} OR ct.NUM_FABRICANTE LIKE :t${i}))`,
      `EXISTS (SELECT 1 FROM ${PRI()}.resp_lote rt JOIN ${PUB()}.cad_vend vt ON vt.CODIGO = rt.ID_RESPONSAVEL WHERE rt.LOTE = l.CODIGO AND (vt.NOME LIKE :t${i} OR vt.APELIDO LIKE :t${i}))`];
    if (/^\d+$/.test(t)) {
      repl[`n${i}`] = Number(t);
      ou.push(`l.CODIGO = :n${i}`, `EXISTS (SELECT 1 FROM ${PRI()}.pro_lote pn WHERE pn.LOTE = l.CODIGO AND (pn.PEDIDO = :n${i} OR pn.PRODUTO = :n${i}))`);
    }
    where.push(`(${ou.join(" OR ")})`);
  });
  const situacoes = String(q.situacao || "").split(",").filter((s) => filtros.SITUACOES[s]);
  if (situacoes.length) { where.push("l.SITUACAO IN (:situacoes)"); repl.situacoes = situacoes; }
  if (q.setor !== undefined && q.setor !== "" && /^\d+$/.test(String(q.setor))) { where.push("l.ORIGEM = :setor"); repl.setor = numero(q.setor); }
  if (numero(q.empresa)) { where.push("s.FILIAL = :empresa"); repl.empresa = numero(q.empresa); }
  if (numero(q.usuario)) { where.push("l.USUARIO = :usuario"); repl.usuario = numero(q.usuario); }
  if (numero(q.produto)) { where.push(`EXISTS (SELECT 1 FROM ${PRI()}.pro_lote pf WHERE pf.LOTE = l.CODIGO AND pf.PRODUTO = :produto)`); repl.produto = numero(q.produto); }
  if (numero(q.responsavel)) { where.push(`EXISTS (SELECT 1 FROM ${PRI()}.resp_lote rf WHERE rf.LOTE = l.CODIGO AND rf.ID_RESPONSAVEL = :responsavel)`); repl.responsavel = numero(q.responsavel); }
  const colunaData = q.tipo_data === "finalizacao" ? "l.DATA_FECHAMENTO" : "l.DATA_ABERTURA";
  if (dataIso(q.data_inicial)) { where.push(`${colunaData} >= :data_inicial`); repl.data_inicial = q.data_inicial; }
  if (dataIso(q.data_final)) { where.push(`${colunaData} <= :data_final`); repl.data_final = q.data_final; }
  if (q.tipo_data === "finalizacao" && (dataIso(q.data_inicial) || dataIso(q.data_final))) where.push("l.DATA_FECHAMENTO > '1900-01-01'");
  if (q.codigos) {
    const lista = String(q.codigos).split(",").map(numero).filter(Boolean).slice(0, 1000);
    if (lista.length) { where.push("l.CODIGO IN (:codigos)"); repl.codigos = lista; }
  }
  if (q.avancado) {
    const compilado = compilar(q.avancado, filtros.campos(), { permitido });
    if (compilado.sql) where.push(sqlComValores(compilado, (v) => dbPrincipal.escape(v)));
  }
  return { where: where.join(" AND ") + (await condicaoVisivel(req)), repl };
}

const ORDENACOES = {
  codigo: "l.CODIGO {d}", data_abertura: "l.DATA_ABERTURA {d}, l.HORA_ABERTURA {d}, l.CODIGO {d}",
  data_fechamento: "l.DATA_FECHAMENTO {d}, l.HORA_FECHAMENTO {d}, l.CODIGO {d}", situacao: "l.SITUACAO {d}, l.CODIGO DESC",
  setor: `${filtros.SQL.SETOR} {d}, l.CODIGO DESC`, usuario: `${filtros.SQL.USUARIO} {d}, l.CODIGO DESC`, empresa: "s.FILIAL {d}, l.CODIGO DESC",
  itens: "itens {d}, l.CODIGO DESC", qtde_total: "qtde_total {d}, l.CODIGO DESC", qtde_produzida: "qtde_produzida {d}, l.CODIGO DESC",
};

function ordemDaListagem(q, extras) {
  try {
    const pedida = JSON.parse(q.ordem || "[]")[0];
    const direcao = pedida && String(pedida.ordem).toLowerCase() === "asc" ? "ASC" : "DESC";
    if (pedida && ORDENACOES[pedida.campo]) return ORDENACOES[pedida.campo].replace(/\{d\}/g, direcao);
    if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, l.CODIGO DESC`;
  } catch (e) { /* ordem inválida: a do desktop */ }
  return "l.CODIGO DESC";
}

const COLUNAS_BASE = () => `l.CODIGO codigo, ${filtros.SQL.ABERTURA} data_abertura, TIME_FORMAT(l.HORA_ABERTURA, '%H:%i') hora_abertura,
  ${filtros.SQL.FECHAMENTO} data_fechamento, IF(l.DATA_FECHAMENTO > '1900-01-01', TIME_FORMAT(l.HORA_FECHAMENTO, '%H:%i'), NULL) hora_fechamento,
  l.SITUACAO situacao, l.ORIGEM origem, ${filtros.SQL.SETOR} setor_nome, IF(s.ATIVO = 'N', 'N', 'S') setor_ativo, s.FILIAL filial,
  l.USUARIO usuario, ${filtros.SQL.USUARIO} usuario_nome, l.FATUR_ENTRADA fatur_entrada, l.FATUR_SAIDA fatur_saida,
  ${filtros.SQL.ITENS()} itens, ${filtros.SQL.QTDE_TOTAL()} qtde_total, ${filtros.SQL.QTDE_PRODUZIDA()} qtde_produzida,
  (SELECT CONCAT(pr.PRODUTO, ' - ', TRIM(IFNULL(p.DESCRICAO, ''))) FROM ${PRI()}.pro_lote pr LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = pr.PRODUTO
    WHERE pr.LOTE = l.CODIGO ORDER BY pr.ITEM LIMIT 1) produtos`;

const formatarLinha = (l) => ({
  ...l, codigo: numero(l.codigo), origem: numero(l.origem), usuario: numero(l.usuario), itens: numero(l.itens),
  qtde_total: n7(l.qtde_total), qtde_produzida: n7(l.qtde_produzida), filial: l.filial === null ? null : numero(l.filial),
  fatur_entrada: numero(l.fatur_entrada), fatur_saida: numero(l.fatur_saida), situacao_texto: filtros.SITUACOES[l.situacao] || l.situacao,
});

module.exports.index = async function (req, res) {
  try {
    if (!(await exigir(req, res, P.CONSULTAR, "consultar os lotes de montagem"))) return;
    const q = req.query;
    const permitido = await filtros.permitido(req);
    const cond = await condicoes(req, q, permitido);
    const [contagem] = await consultar(`SELECT COUNT(*) total ${FROM()} WHERE ${cond.where}`, cond.repl);
    const total = numero(contagem.total);
    if (q.somente_total === "1") return res.json({ total });

    const catalogo = filtros.colunas();
    const pedidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido) : colunasGrid.colunasPadrao(catalogo, permitido);
    const extras = pedidas.filter((c) => catalogo[c].sql);
    const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
    const pagina = limit > 0 ? `LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : "";
    const linhas = await consultar(`SELECT ${COLUNAS_BASE()}${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join("")}
      ${FROM()} WHERE ${cond.where} ORDER BY ${ordemDaListagem(q, extras)} ${pagina}`, cond.repl);
    res.json({ total, data: linhas.map(formatarLinha) });
  } catch (e) {
    responderErro(res, e, "consultar os lotes de montagem");
  }
};

module.exports.filtros = (req, res) => filtros.catalogo(req, res);

/** GET /lote_montagem/setores — setores das empresas liberadas (filtro e formulário). */
module.exports.setores = async function (req, res) {
  try {
    if (!(await tem(req, P.CONSULTAR)) && !(await tem(req, P.NOVO))) return exigir(req, res, P.CONSULTAR, "consultar os lotes de montagem");
    res.json({ data: (await setoresDoUsuario(req)).map((s) => ({ ...s, codigo: numero(s.codigo), filial: numero(s.filial) })) });
  } catch (e) {
    responderErro(res, e, "consultar os setores");
  }
};

/** GET /lote_montagem/produtos?produtos=1,2&setor= — dados dos produtos do formulário, com a composição da engenharia. */
module.exports.produtos = async function (req, res) {
  try {
    if (!(await tem(req, P.NOVO)) && !(await tem(req, P.ALTERAR))) return exigir(req, res, P.NOVO, "incluir lotes de montagem");
    const ids = String(req.query.produtos || "").split(",").map(numero).filter(Boolean).slice(0, MAX_PRODUTOS);
    const produtos = await lerProdutos(ids);
    const eng = await engenharia(ids);
    const subs = await lerProdutos([...eng.values()].flat().map((c) => c.subproduto));
    let casas = 7;
    if (numero(req.query.setor)) {
      const [s] = await consultar(`SELECT FILIAL FROM ${PRI()}.setores WHERE CODIGO = :setor`, { setor: numero(req.query.setor) });
      if (s) casas = (await parametrosEmpresa(s.FILIAL)).casas;
    }
    // Composição personalizada dos itens de pedido (comp_orca), por unidade: pedidos=pedido:sequencia,...
    const pares = String(req.query.pedidos || "").split(",").map((x) => x.split(":").map(numero)).filter(([pd, sq]) => pd > 0 && sq > 0).slice(0, MAX_PRODUTOS)
      .map(([pedido, sequencia]) => ({ pedido, sequencia }));
    const doPedido = await composicaoDoPedido(pares);
    const subsPedido = await lerProdutos([...doPedido.values()].flatMap((i) => i.componentes.map((c) => c.subproduto)).filter((id) => !subs.has(id)));
    subsPedido.forEach((v, k) => subs.set(k, v));
    const descrever = (c) => { const p = subs.get(c.subproduto) || {}; return { ...c, descricao: p.descricao || `Produto ${c.subproduto}`, unidade: p.unidade || "UN", controla_lote: p.controla_lote || "N", ativo: p.ativo || "S" }; };
    res.json({
      casas,
      pedidos: Object.fromEntries([...doPedido].filter(([, i]) => i.componentes.length).map(([k, i]) => [k, { produto: i.produto, composicao: i.componentes.map(descrever) }])),
      data: ids.filter((id) => produtos.has(id)).map((id) => {
        const { custo_medio, ...p } = produtos.get(id);
        return { ...p, composicao: (eng.get(id) || []).map(descrever) };
      }),
    });
  } catch (e) {
    responderErro(res, e, "consultar os produtos do lote");
  }
};

/* ------------------------------------------------------------------ um lote */

/** Lote visível ao usuário com produtos, composição e responsáveis; null quando não existe ou não pode ver. */
async function lerLote(req, codigo, transaction) {
  const cond = await condicaoVisivel(req);
  const [cab] = await consultar(`SELECT ${COLUNAS_BASE()} ${FROM()} WHERE l.CODIGO = :codigo${cond}`, { codigo: numero(codigo) }, transaction);
  if (!cab) return null;
  const c = numero(cab.codigo);
  const [produtos, composicao, responsaveis, separados] = await Promise.all([
    consultar(`SELECT pl.ITEM item, pl.PRODUTO produto, pl.QTDE qtde, pl.PRODUZIDO produzido, pl.PEDIDO pedido, pl.SEQUENCIA sequencia, TRIM(IFNULL(pl.OBSERVACAO, '')) observacao
      FROM ${PRI()}.pro_lote pl WHERE pl.LOTE = :c ORDER BY pl.ITEM`, { c }, transaction),
    consultar(`SELECT cl.ITEM item, cl.SEQ seq, cl.SUBPRODUTO subproduto, cl.QUANTIDADE quantidade, cl.QTDE_SEPARADA separada, IFNULL(cl.QTDE_MONTADA, 0) montada
      FROM ${PRI()}.comp_lote cl WHERE cl.LOTE = :c ORDER BY cl.ITEM, cl.SEQ`, { c }, transaction),
    consultar(`SELECT r.ID_RESPONSAVEL codigo, COALESCE(NULLIF(TRIM(v.NOME), ''), NULLIF(TRIM(v.APELIDO), ''), CONCAT('Colaborador ', r.ID_RESPONSAVEL)) nome
      FROM ${PRI()}.resp_lote r LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = r.ID_RESPONSAVEL WHERE r.LOTE = :c ORDER BY nome`, { c }, transaction),
    consultar(`SELECT x.ITEM item, COUNT(*) n FROM (SELECT ITEM FROM ${PRI()}.lotes_series_comp_lote WHERE LOTE = :c UNION ALL SELECT ITEM FROM ${PRI()}.lotes_series_lote WHERE LOTE = :c) x GROUP BY x.ITEM`, { c }, transaction),
  ]);
  const cadastro = await lerProdutos([...produtos.map((p) => p.produto), ...composicao.map((x) => x.subproduto)], transaction);
  const prod = (id) => cadastro.get(numero(id)) || { codigo: numero(id), descricao: `Produto ${id}`, unidade: "UN", controla_lote: "N", ativo: "S", custo_medio: 0 };
  const comLotes = new Map(separados.map((s) => [numero(s.item), numero(s.n)]));
  const itens = produtos.map((p) => {
    const item = numero(p.item);
    const comp = composicao.filter((x) => numero(x.item) === item).map((x) => {
      const cp = prod(x.subproduto);
      return { seq: numero(x.seq), subproduto: numero(x.subproduto), descricao: cp.descricao, unidade: cp.unidade, controla_lote: cp.controla_lote, ativo: cp.ativo,
        quantidade: n7(x.quantidade), separada: n7(x.separada), montada: n7(x.montada), custo_medio: cp.custo_medio };
    });
    const pp = prod(p.produto);
    const travado = numero(p.produzido) > 0 || comp.some((x) => x.montada > 0) || (comLotes.get(item) || 0) > 0;
    return {
      item, produto: numero(p.produto), descricao: pp.descricao, referencia: pp.referencia || "", unidade: pp.unidade, controla_lote: pp.controla_lote, ativo: pp.ativo,
      fracionavel: pp.fracionavel, custo_medio: pp.custo_medio, quantidade: n7(p.qtde), produzido: n7(p.produzido), pedido: numero(p.pedido), sequencia: numero(p.sequencia),
      observacao: p.observacao, travado, composicao: comp,
    };
  });
  return { ...formatarLinha(cab), produtos: itens, responsaveis: responsaveis.map((r) => ({ codigo: numero(r.codigo), nome: r.nome })) };
}

/** Movimentos de estoque gerados pelo lote (finalização do SAX Web e baixas do desktop) e os pedidos dos produtos. */
async function extrasDoLote(lote) {
  const codigo = lote.codigo;
  const [movimentos, pedidos] = await Promise.all([
    consultar(`SELECT m.CODIGO codigo, m.TIPO tipo, m.ENT_SAI ent_sai, DATE_FORMAT(m.DATA_MVTO, '%Y-%m-%d') data, TIME_FORMAT(m.HORA_MVTO, '%H:%i') hora,
        m.PRODUTO produto, TRIM(IFNULL(p.DESCRICAO, '')) descricao, m.SETOR setor, TRIM(IFNULL(s.NOME, '')) setor_nome, m.QUANTIDADE quantidade, IFNULL(m.CANCELADA, 'N') cancelada
      FROM ${PRI()}.mvto_produtos m LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO LEFT JOIN ${PRI()}.setores s ON s.CODIGO = m.SETOR
      WHERE m.CHAVE_MVTO = :codigo AND m.TIPO IN ('P', 'PU') AND (m.LOTE_MONTAGEM_ID = :codigo OR (IFNULL(m.LOTE_MONTAGEM_ID, 0) = 0 AND m.COMPLEMENTO LIKE '%lote%'))
      ORDER BY m.DATA_MVTO, m.HORA_MVTO, m.CODIGO LIMIT 500`, { codigo }).catch(() => []),
    consultar(`SELECT DISTINCT o.CODIGO codigo, o.SITUACAO situacao, o.FILIAL filial, TRIM(IFNULL(c.NOME, '')) cliente_nome
      FROM ${PRI()}.pro_lote pl JOIN ${PRI()}.cad_orca o ON o.CODIGO = pl.PEDIDO LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE
      WHERE pl.LOTE = :codigo AND pl.PEDIDO > 0 ORDER BY o.CODIGO`, { codigo }).catch(() => []),
  ]);
  return {
    movimentos: movimentos.map((m) => ({ ...m, codigo: numero(m.codigo), produto: numero(m.produto), setor: numero(m.setor), quantidade: n7(m.quantidade) })),
    pedidos: pedidos.map((p) => ({ ...p, codigo: numero(p.codigo), filial: numero(p.filial) })),
  };
}

const naoEncontrado = (codigo) => new ErroLote(404, `Lote de montagem ${codigo} não encontrado ou de um setor de empresa não liberada para você.`);

module.exports.detalhe = async function (req, res) {
  try {
    if (!(await exigir(req, res, P.CONSULTAR, "consultar os lotes de montagem"))) return;
    const codigo = pk(req.params.id);
    const lote = await lerLote(req, codigo);
    if (!lote) throw naoEncontrado(codigo);
    const verCusto = await tem(req, P.CUSTOS);
    if (!verCusto) lote.produtos.forEach((p) => { delete p.custo_medio; p.composicao.forEach((c) => { delete c.custo_medio; }); });
    const aberto = lote.situacao === "A";
    const produzido = lote.produtos.some((p) => p.produzido > 0);
    res.json({
      ...lote, ...(await extrasDoLote(lote)), ver_custo: verCusto,
      pode: { alterar: aberto, finalizar: aberto, reabrir: lote.situacao === "F", excluir: aberto && !produzido },
    });
  } catch (e) {
    responderErro(res, e, "consultar o lote de montagem");
  }
};

/** GET /lote_montagem/0/relatorio?codigos=1,2 — dados da ficha do lote (063.05; custos com 063.09). */
module.exports.relatorio = async function (req, res) {
  try {
    if (!(await exigir(req, res, P.RELATORIOS, "emitir relatórios de lotes de montagem"))) return;
    const codigos = [...new Set(String(req.query.codigos || req.params.id || "").split(",").map(numero).filter(Boolean))].slice(0, 20);
    if (!codigos.length) throw new ErroLote(422, "Informe os lotes da ficha.");
    const verCusto = req.query.custos === "1" && (await tem(req, P.CUSTOS));
    const lista = [];
    for (const codigo of codigos) {
      const lote = await lerLote(req, codigo);
      if (!lote) throw naoEncontrado(codigo);
      lote.produtos.forEach((p) => {
        p.composicao.forEach((c) => { if (verCusto) c.custo_total = Math.round(c.quantidade * c.custo_medio * 100) / 100; else delete c.custo_medio; });
        if (verCusto) p.custo_componentes = Math.round(p.composicao.reduce((t, c) => t + (c.custo_total || 0), 0) * 100) / 100;
        else delete p.custo_medio;
      });
      lista.push(lote);
    }
    res.json({ data: lista, custos: verCusto });
  } catch (e) {
    responderErro(res, e, "gerar a ficha do lote de montagem");
  }
};

/* ------------------------------------------------------------------ gravar (novo e alterar) */

const ROTULOS = {
  data_abertura: "Data de abertura", hora_abertura: "Hora de abertura", setor: "Setor de origem", situacao: "Situação",
  data_fechamento: "Data de finalização", produtos: "Produtos", composicao: "Composição", responsaveis: "Responsáveis",
};

const textoProdutos = (lote) => lote.produtos.map((p) => `${p.item}. ${p.produto} - ${p.descricao}: ${qtd(p.quantidade)}${p.produzido > 0 ? ` (produzido ${qtd(p.produzido)})` : ""}${p.pedido ? ` · pedido ${p.pedido}` : ""}${p.observacao ? ` · ${p.observacao}` : ""}`).join("; ");
const textoComposicao = (lote) => lote.produtos.map((p) => `${p.item}: ${p.composicao.map((c) => `${c.subproduto} × ${qtd(c.quantidade)}`).join(", ") || "sem composição"}`).join("; ");

/** Retrato do lote para a auditoria (mesmos nomes da tela). */
function retrato(lote) {
  if (!lote) return null;
  return {
    data_abertura: dataBr(lote.data_abertura), hora_abertura: lote.hora_abertura || "", setor: lote.origem ? `${lote.origem} - ${lote.setor_nome || ""}` : "",
    situacao: lote.situacao_texto, data_fechamento: dataBr(lote.data_fechamento), produtos: textoProdutos(lote), composicao: textoComposicao(lote),
    responsaveis: lote.responsaveis.map((r) => `${r.codigo} - ${r.nome}`).join(", "),
  };
}

/**
 * Confere o corpo da gravação. Devolve { setor, filial, data, hora, produtos: [...], responsaveis: [...], avisos }.
 * `atual` (alterar) traz o lote gravado: itens travados não mudam. Problemas de preenchimento: 422 com a lista.
 */
async function prepararGravacao(req, b, atual = null) {
  const problemas = [];
  const avisos = [];

  // Setor de origem: obrigatório, existente, ativo e de empresa liberada
  const setor = numero(b.setor ?? b.origem);
  let filial = 0;
  if (!setor) problemas.push("Escolha o setor de origem.");
  else {
    const [s] = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, FILIAL filial, IF(ATIVO = 'N', 'N', 'S') ativo FROM ${PRI()}.setores WHERE CODIGO = :setor`, { setor });
    if (!s) problemas.push(`O setor ${setor} não existe.`);
    else {
      if (!(await filiais.liberada(req, numero(s.filial)))) {
        throw new ErroLote(403, `Você não tem acesso ao setor ${s.codigo} - ${s.nome} (empresa ${s.filial}): ele é de uma empresa não liberada para você em Colaboradores &gt; Liberação de filial.`);
      }
      if (s.ativo === "N" && !(atual && atual.origem === setor)) problemas.push(`O setor ${s.codigo} - ${s.nome} está inativo: escolha um setor ativo.`);
      filial = numero(s.filial);
    }
  }
  if (atual && setor && atual.origem !== setor && atual.produtos.some((p) => p.travado)) {
    problemas.push("O setor de origem não pode mudar: o lote já tem produção, componente montado ou lote/série separado.");
  }

  // Data e hora de abertura: só com a 063.11 (sem ela vale agora, no novo, e a gravada, no alterar)
  const { dia, hora } = agora();
  let data = atual ? atual.data_abertura || dia : dia;
  let horaAb = atual ? `${atual.hora_abertura || "00:00"}:00` : hora;
  const dataPedida = dataIso(b.data_abertura);
  const horaPedida = horaValida(b.hora_abertura);
  const difere = (dataPedida && dataPedida !== data) || (!!atual && !!horaPedida && horaPedida.slice(0, 5) !== (atual.hora_abertura || ""));
  if (b.data_abertura && !dataPedida) problemas.push("Informe uma data de abertura válida.");
  const podeData = (dataPedida || horaPedida) ? await tem(req, P.DATA_ABERTURA) : false;
  if (difere && !podeData) {
    throw new ErroLote(403, `Você não tem permissão para alterar a data de abertura do lote.${caminho(P.DATA_ABERTURA)}`, { permissao: P.DATA_ABERTURA });
  }
  const mudaData = podeData && !!(dataPedida || horaPedida);
  if (mudaData) {
    if (dataPedida) data = dataPedida;
    if (horaPedida) horaAb = horaPedida;
  }

  const { casas, separarAuto } = await parametrosEmpresa(filial);

  // Produtos
  const pedidos = Array.isArray(b.produtos) ? b.produtos.slice(0, MAX_PRODUTOS + 1) : [];
  if (pedidos.length > MAX_PRODUTOS) problemas.push(`O lote aceita até ${MAX_PRODUTOS} produtos.`);
  if (!pedidos.length) problemas.push("Informe ao menos um produto a montar.");
  const ids = pedidos.map((p) => numero(p.produto));
  const subIds = pedidos.flatMap((p) => (Array.isArray(p.composicao) ? p.composicao.map((c) => numero(c.subproduto)) : []));
  const cadastro = await lerProdutos([...ids, ...subIds]);
  const eng = await engenharia(ids.filter((id, i) => !Array.isArray(pedidos[i].composicao)));
  // Item de pedido (pedido + sequência): confere o produto do item e, sem composição informada, usa a personalizada do
  // pedido (comp_orca) × quantidade, como o "Enviar" da Necessidade de montagem do desktop; sem ela, a engenharia
  const doPedido = await composicaoDoPedido(pedidos.filter((p) => !(atual && numero(p.item) && atual.produtos.some((a) => a.item === numero(p.item) && a.travado)))
    .map((p) => ({ pedido: p.pedido, sequencia: p.sequencia })));
  const engSubs = await lerProdutos([...[...eng.values()].flat(), ...[...doPedido.values()].flatMap((i) => i.componentes)].map((c) => c.subproduto).filter((id) => !cadastro.has(id)));
  engSubs.forEach((v, k) => cadastro.set(k, v));

  const atuais = new Map((atual ? atual.produtos : []).map((p) => [p.item, p]));
  const usados = new Set();
  const produtos = [];
  pedidos.forEach((p, i) => {
    const n = i + 1;
    const id = numero(p.produto);
    const item = numero(p.item);
    const anterior = item && atuais.has(item) ? atuais.get(item) : null;
    if (item && !anterior) { problemas.push(`Produto ${n}: o item ${item} não é deste lote.`); return; }
    if (anterior) usados.add(item);
    const prod = cadastro.get(id);
    const nome = prod ? `Produto ${n} (${prod.descricao})` : `Produto ${n}`;
    if (!id) { problemas.push(`Produto ${n}: escolha o produto.`); return; }
    if (!prod) { problemas.push(`Produto ${n}: o produto ${id} não existe.`); return; }
    const quantidade = n7(String(p.quantidade ?? "").replace(",", "."));
    const observacao = texto(p.observacao).slice(0, 255);

    if (anterior && anterior.travado) {
      // Item com produção, componente montado ou lote/série separado: só a observação muda
      if (anterior.produto !== id || Math.abs(anterior.quantidade - quantidade) > 1e-7 || (Array.isArray(p.composicao) && textoComp(p.composicao) !== textoComp(anterior.composicao))) {
        problemas.push(`${nome}: o item ${item} já tem produção, componente montado ou lote/série separado; o produto, a quantidade e a composição não podem mudar.`);
      }
      produtos.push({ item, manter: true, observacao, anterior });
      return;
    }
    if (prod.ativo === "N" && !(anterior && anterior.produto === id)) problemas.push(`${nome}: o produto está inativo.`);
    const chavePedido = numero(p.pedido) && numero(p.sequencia) ? `${numero(p.pedido)}:${numero(p.sequencia)}` : "";
    const itemPedido = chavePedido ? doPedido.get(chavePedido) : null;
    const mudouPedido = !anterior || anterior.pedido !== numero(p.pedido) || anterior.sequencia !== numero(p.sequencia);
    if (chavePedido && !itemPedido && mudouPedido) problemas.push(`${nome}: o pedido ${numero(p.pedido)} não tem o item ${numero(p.sequencia)}.`);
    else if (itemPedido && itemPedido.produto !== id && mudouPedido) problemas.push(`${nome}: o item ${numero(p.sequencia)} do pedido ${numero(p.pedido)} é de outro produto (${itemPedido.produto}).`);
    if (!(quantidade > 0)) problemas.push(`${nome}: a quantidade deve ser maior que zero.`);
    else if (prod.fracionavel === "N" && casasDe(quantidade) > 0) problemas.push(`${nome}: a unidade ${prod.unidade} não é fracionável; use número inteiro.`);
    else if (casasDe(quantidade) > casas) problemas.push(`${nome}: a quantidade aceita no máximo ${casas} casas decimais.`);

    let composicao;
    if (Array.isArray(p.composicao)) {
      composicao = [];
      for (const c of p.composicao) {
        const sub = numero(c.subproduto);
        const qc = n7(String(c.quantidade ?? "").replace(",", "."));
        if (!sub || !cadastro.has(sub)) { problemas.push(`${nome}: componente ${sub || "sem código"} não existe.`); continue; }
        if (sub === id) { problemas.push(`${nome}: o produto não pode ser componente dele mesmo.`); continue; }
        if (!(qc >= 0)) { problemas.push(`${nome}: a quantidade do componente ${sub} é inválida.`); continue; }
        if (qc > 0) composicao.push({ subproduto: sub, quantidade: qc });
      }
    } else if (anterior && anterior.produto === id && Math.abs(anterior.quantidade - quantidade) < 1e-7) {
      composicao = anterior.composicao.map((c) => ({ subproduto: c.subproduto, quantidade: c.quantidade }));
    } else if (itemPedido && itemPedido.produto === id && itemPedido.componentes.length) {
      composicao = itemPedido.componentes.map((c) => ({ subproduto: c.subproduto, quantidade: n7(c.quantidade * quantidade) }));
    } else {
      composicao = (eng.get(id) || []).map((c) => ({ subproduto: c.subproduto, quantidade: n7(c.quantidade * quantidade) }));
    }
    if (!composicao.length) avisos.push(`${prod.descricao}: sem composição; ao finalizar, só entra o produto montado (nenhum componente é baixado).`);
    composicao.forEach((c) => {
      const cp = cadastro.get(c.subproduto);
      c.separada = separarAuto && cp && cp.controla_lote !== "S" ? c.quantidade : 0;
    });
    produtos.push({
      item: anterior ? item : 0, produto: id, quantidade, pedido: numero(p.pedido), sequencia: numero(p.pedido) ? numero(p.sequencia) : 0, observacao, composicao, anterior,
    });
  });

  // Itens removidos: os travados não saem
  const removidos = (atual ? atual.produtos : []).filter((p) => !usados.has(p.item));
  removidos.filter((p) => p.travado).forEach((p) => problemas.push(`O item ${p.item} (${p.descricao}) já tem produção, componente montado ou lote/série separado e não pode sair do lote.`));

  // Pedidos de venda informados
  const pedidosVenda = [...new Set(produtos.filter((p) => !p.manter && p.pedido).map((p) => p.pedido))];
  if (pedidosVenda.length) {
    const achados = await consultar(`SELECT CODIGO FROM ${PRI()}.cad_orca WHERE CODIGO IN (:lista)`, { lista: pedidosVenda });
    pedidosVenda.filter((pv) => !achados.some((a) => numero(a.CODIGO) === pv)).forEach((pv) => problemas.push(`O pedido ${pv} não existe.`));
  }

  // Responsáveis (colaboradores), sem repetir
  const responsaveis = [...new Set((Array.isArray(b.responsaveis) ? b.responsaveis : []).map((r) => numero(typeof r === "object" && r ? r.codigo : r)).filter(Boolean))].slice(0, 100);
  if (responsaveis.length) {
    const achados = await consultar(`SELECT CODIGO FROM ${PUB()}.cad_vend WHERE CODIGO IN (:lista)`, { lista: responsaveis });
    responsaveis.filter((r) => !achados.some((a) => numero(a.CODIGO) === r)).forEach((r) => problemas.push(`O responsável ${r} não existe no cadastro de colaboradores.`));
  }

  if (problemas.length) throw new ErroLote(422, problemas.length === 1 ? problemas[0] : "Confira os dados do lote.", { problemas });
  return { setor, filial, data, hora: horaAb, mudaData: !!mudaData, produtos, removidos, responsaveis, avisos };
}

const textoComp = (lista) => (lista || []).filter((c) => n7(c.quantidade) > 0).map((c) => `${numero(c.subproduto)}:${n7(c.quantidade)}`).join("|");

/** Grava produtos, composição e responsáveis do lote (dentro da transação). */
async function gravarFilhos(codigo, dados, transaction) {
  const exec = (sql, replacements = {}) => dbPrincipal.query(sql, { replacements, transaction });
  // Itens que saem (não travados): produtos e composição; lotes/séries deles pela rotina de estoque
  for (const r of dados.removidos) {
    await estoque.apagarLotesMontagem({ lote: codigo, item: r.item }, { transaction });
    await exec(`DELETE FROM ${PRI()}.comp_lote WHERE LOTE = :codigo AND ITEM = :item`, { codigo, item: r.item });
    await exec(`DELETE FROM ${PRI()}.pro_lote WHERE LOTE = :codigo AND ITEM = :item`, { codigo, item: r.item });
  }
  const [mx] = await consultar(`SELECT IFNULL(MAX(ITEM), 0) n FROM ${PRI()}.pro_lote WHERE LOTE = :codigo`, { codigo }, transaction);
  let proximo = numero(mx && mx.n);
  for (const p of dados.produtos) {
    if (p.manter) {
      await exec(`UPDATE ${PRI()}.pro_lote SET OBSERVACAO = :obs WHERE LOTE = :codigo AND ITEM = :item`, { codigo, item: p.item, obs: p.observacao });
      continue;
    }
    let item = p.item;
    if (item) {
      await exec(`UPDATE ${PRI()}.pro_lote SET PRODUTO = :produto, QTDE = :qtde, PEDIDO = :pedido, SEQUENCIA = :seq, OBSERVACAO = :obs WHERE LOTE = :codigo AND ITEM = :item`,
        { codigo, item, produto: p.produto, qtde: p.quantidade, pedido: p.pedido, seq: p.sequencia, obs: p.observacao });
      await exec(`DELETE FROM ${PRI()}.comp_lote WHERE LOTE = :codigo AND ITEM = :item`, { codigo, item });
    } else {
      item = ++proximo;
      await exec(`INSERT INTO ${PRI()}.pro_lote (LOTE, ITEM, PEDIDO, SEQUENCIA, PRODUTO, QTDE, PRODUZIDO, OBSERVACAO, CRIAR_MONTAGEM)
        VALUES (:codigo, :item, :pedido, :seq, :produto, :qtde, 0, :obs, 'N')`, { codigo, item, produto: p.produto, qtde: p.quantidade, pedido: p.pedido, seq: p.sequencia, obs: p.observacao });
    }
    let seq = 0;
    for (const c of p.composicao) {
      await exec(`INSERT INTO ${PRI()}.comp_lote (LOTE, ITEM, SEQ, SUBPRODUTO, QUANTIDADE, QTDE_SEPARADA, QTDE_MONTADA) VALUES (:codigo, :item, :seq, :sub, :qtd, :sep, 0)`,
        { codigo, item, seq: ++seq, sub: c.subproduto, qtd: c.quantidade, sep: c.separada || 0 });
    }
  }
  await exec(`DELETE FROM ${PRI()}.resp_lote WHERE LOTE = :codigo`, { codigo });
  for (const r of dados.responsaveis) {
    await exec(`INSERT INTO ${PRI()}.resp_lote (LOTE, ID_RESPONSAVEL) VALUES (:codigo, :r)`, { codigo, r });
  }
}

module.exports.criar = async function (req, res) {
  try {
    if (!(await exigir(req, res, P.NOVO, "incluir lotes de montagem"))) return;
    const dados = await prepararGravacao(req, req.body || {});
    const codigo = await dbPrincipal.transaction(async (transaction) => {
      const [id] = await dbPrincipal.query(`INSERT INTO ${PRI()}.cad_lote (DATA_ABERTURA, HORA_ABERTURA, FATUR_ENTRADA, FATUR_SAIDA, USUARIO, SITUACAO, ORIGEM)
        VALUES (:data, :hora, 0, 0, :usuario, 'A', :setor)`, { replacements: { data: dados.data, hora: dados.hora, usuario: numero(req.userId), setor: dados.setor }, type: QueryTypes.INSERT, transaction });
      await gravarFilhos(numero(id), dados, transaction);
      return numero(id);
    });
    const depois = retrato(await lerLote(req, codigo));
    await auditoria.registrar(req, { tabela: "cad_lote", entidade: "Lote de montagem", registroId: codigo, acao: "I", rotulos: ROTULOS, depois, descricao: `lote de montagem ${codigo} incluído` });
    res.status(201).json({ message: `Lote de montagem ${codigo} gravado em aberto.`, codigo, situacao: "A", avisos: dados.avisos });
  } catch (e) {
    responderErro(res, e, "gravar o lote de montagem");
  }
};

module.exports.alterar = async function (req, res) {
  try {
    if (!(await exigir(req, res, P.ALTERAR, "alterar lotes de montagem"))) return;
    const codigo = pk(req.params.id);
    const atual = await lerLote(req, codigo);
    if (!atual) throw naoEncontrado(codigo);
    if (atual.situacao !== "A") throw new ErroLote(409, `O lote de montagem ${codigo} está finalizado: só é possível alterar um lote aberto (reabra o lote, se precisar).`);
    const dados = await prepararGravacao(req, req.body || {}, atual);
    await dbPrincipal.transaction(async (transaction) => {
      const [trava] = await consultar(`SELECT SITUACAO FROM ${PRI()}.cad_lote WHERE CODIGO = :codigo FOR UPDATE`, { codigo }, transaction);
      if (!trava || trava.SITUACAO !== "A") throw new ErroLote(409, `O lote de montagem ${codigo} foi finalizado por outra pessoa: só é possível alterar um lote aberto.`);
      await dbPrincipal.query(`UPDATE ${PRI()}.cad_lote SET DATA_ABERTURA = IF(:muda, :data, DATA_ABERTURA), HORA_ABERTURA = IF(:muda, :hora, HORA_ABERTURA), ORIGEM = :setor WHERE CODIGO = :codigo`,
        { replacements: { codigo, muda: dados.mudaData ? 1 : 0, data: dados.data, hora: dados.hora, setor: dados.setor }, transaction });
      await gravarFilhos(codigo, dados, transaction);
    });
    const depois = retrato(await lerLote(req, codigo));
    await auditoria.registrar(req, { tabela: "cad_lote", entidade: "Lote de montagem", registroId: codigo, acao: "A", rotulos: ROTULOS, antes: retrato(atual), depois });
    res.json({ message: `Lote de montagem ${codigo} alterado.`, codigo, avisos: dados.avisos });
  } catch (e) {
    responderErro(res, e, "alterar o lote de montagem");
  }
};

/* ------------------------------------------------------------------ excluir, reabrir */

/** Motivo que impede excluir o lote (como o desktop: finalizado ou com produção), ou "" quando pode. */
function bloqueioExclusao(lote) {
  if (lote.situacao === "F") return "está finalizado e movimentou o estoque (reabra o lote antes, se for o caso)";
  const produzido = lote.produtos.reduce((t, p) => t + p.produzido, 0);
  if (produzido > 0) return `já tem produtos produzidos (${qtd(produzido)}): o estoque foi movimentado`;
  return "";
}

module.exports.excluir = async function (req, res) {
  try {
    if (!(await exigir(req, res, P.EXCLUIR, "excluir lotes de montagem"))) return;
    const codigos = [...new Set(String(req.params.id || "").split(",").map(pk).filter(Boolean))].slice(0, 500);
    if (!codigos.length) throw new ErroLote(422, "Informe os lotes a excluir.");
    const lotes = [];
    for (const codigo of codigos) {
      const lote = await lerLote(req, codigo);
      if (!lote) throw naoEncontrado(codigo);
      lotes.push(lote);
    }
    const bloqueados = lotes.map((l) => [l, bloqueioExclusao(l)]).filter(([, motivo]) => motivo).map(([l, motivo]) => `Lote ${l.codigo}${l.setor_nome ? ` (${l.setor_nome})` : ""}: ${motivo}`);
    if (bloqueados.length) {
      return res.status(409).json({
        message: codigos.length > 1 ? `Nenhum lote foi excluído: ${bloqueados.length} dos ${codigos.length} selecionados não podem ser excluídos.` : `O lote ${codigos[0]} não pode ser excluído: ${bloqueioExclusao(lotes[0])}.`,
        bloqueados,
      });
    }
    await dbPrincipal.transaction(async (transaction) => {
      const exec = (sql, replacements) => dbPrincipal.query(sql, { replacements, transaction });
      for (const lote of lotes) {
        const codigo = lote.codigo;
        const [trava] = await consultar(`SELECT SITUACAO FROM ${PRI()}.cad_lote WHERE CODIGO = :codigo FOR UPDATE`, { codigo }, transaction);
        const [prod] = await consultar(`SELECT IFNULL(SUM(PRODUZIDO), 0) t FROM ${PRI()}.pro_lote WHERE LOTE = :codigo`, { codigo }, transaction);
        if (!trava || trava.SITUACAO !== "A" || numero(prod.t) > 0) throw new ErroLote(409, `O lote ${codigo} mudou enquanto era excluído (finalizado ou com produção): nada foi excluído.`, { bloqueados: [`Lote ${codigo}: finalizado ou com produção`] });
        await estoque.apagarLotesMontagem({ lote: codigo }, { transaction });
        await exec(`DELETE FROM ${PRI()}.comp_lote WHERE LOTE = :codigo`, { codigo });
        await exec(`DELETE FROM ${PRI()}.pro_lote WHERE LOTE = :codigo`, { codigo });
        await exec(`DELETE FROM ${PRI()}.resp_lote WHERE LOTE = :codigo`, { codigo });
        await exec(`DELETE FROM ${PRI()}.cad_lote WHERE CODIGO = :codigo`, { codigo });
      }
    });
    for (const lote of lotes) {
      await auditoria.registrar(req, { tabela: "cad_lote", entidade: "Lote de montagem", registroId: lote.codigo, acao: "E", rotulos: ROTULOS, antes: retrato(lote), descricao: `lote de montagem ${lote.codigo} excluído` });
    }
    res.json({ message: lotes.length === 1 ? `Lote de montagem ${lotes[0].codigo} excluído.` : `${lotes.length} lotes de montagem excluídos.`, codigos });
  } catch (e) {
    responderErro(res, e, "excluir o lote de montagem");
  }
};

/** POST /lote_montagem/:id/reabrir — como o desktop (popReabrirLoteClick): só desfaz a finalização; o estoque não é estornado. */
module.exports.reabrir = async function (req, res) {
  try {
    if (!(await exigir(req, res, P.REABRIR, "reabrir lotes de montagem"))) return;
    const codigo = pk(req.params.id);
    const atual = await lerLote(req, codigo);
    if (!atual) throw naoEncontrado(codigo);
    if (atual.situacao !== "F") throw new ErroLote(409, `O lote de montagem ${codigo} não está finalizado.`);
    if (atual.fatur_entrada || atual.fatur_saida) {
      throw new ErroLote(409, `O lote de montagem ${codigo} tem faturamentos gerados na finalização pelo SAX desktop (${[atual.fatur_entrada ? `entrada ${atual.fatur_entrada}` : "", atual.fatur_saida ? `saída ${atual.fatur_saida}` : ""].filter(Boolean).join(", ")}): reabra-o pelo SAX desktop, que exclui esses faturamentos.`);
    }
    await dbPrincipal.transaction(async (transaction) => {
      const [trava] = await consultar(`SELECT SITUACAO FROM ${PRI()}.cad_lote WHERE CODIGO = :codigo FOR UPDATE`, { codigo }, transaction);
      if (!trava || trava.SITUACAO !== "F") throw new ErroLote(409, `O lote de montagem ${codigo} não está finalizado.`);
      await dbPrincipal.query(`UPDATE ${PRI()}.cad_lote SET SITUACAO = 'A', DATA_FECHAMENTO = 0, HORA_FECHAMENTO = 0 WHERE CODIGO = :codigo`, { replacements: { codigo }, transaction });
    });
    await auditoria.registrar(req, {
      tabela: "cad_lote", entidade: "Lote de montagem", registroId: codigo, acao: "A", rotulos: ROTULOS,
      antes: { situacao: "Finalizado", data_fechamento: dataBr(atual.data_fechamento) }, depois: { situacao: "Aberto", data_fechamento: "" },
      descricao: `reabertura do lote ${codigo}`,
    });
    res.json({ success: true, message: `Lote de montagem ${codigo} reaberto. O estoque movimentado na finalização não foi estornado: ao finalizar de novo, só o que faltar produzir é movimentado.` });
  } catch (e) {
    responderErro(res, e, "reabrir o lote de montagem");
  }
};

/* ------------------------------------------------------------------------------------------------------------------
 * POST /lote_montagem/:id/efetivar { composicao?: [{ item | produto, subproduto, quantidade }], itens_composicao?: [item],
 *   lotes?: [{ tipo: 'P', item, lotes } | { tipo: 'PU', item, seq, lotes }] }  (063.07)
 *
 * Efetiva (finaliza) o lote de montagem numa única transação, pela rotina única de estoque
 * (services/estoque/movimento.js), como a montagem do desktop (uGerarLoteMontagem.pas / BaixaProducao.pas):
 *   - entrada P/E do que falta produzir de cada produto do lote (pro_lote.QTDE − PRODUZIDO) no setor do lote (ORIGEM);
 *   - saída PU/S do que falta montar de cada componente (comp_lote.QUANTIDADE − QTDE_MONTADA): a composição gravada no
 *     lote ou, sem ela, a engenharia do produto (com_prod) × quantidade; `composicao` substitui a composição de um item
 *     antes de gravar (só item sem produção);
 *   - pro_lote.PRODUZIDO = QTDE, comp_lote.QTDE_MONTADA = QUANTIDADE, cad_lote fechado (SITUACAO 'F').
 *   Lote já todo produzido (ex.: produção pelo desktop ou lote reaberto) só é fechado, sem movimento.
 * Lotes/séries (etapa 5), como o desktop (BaixaProducao.pas BaixarAntigo e SeparComp.pas):
 *   - componente que controla lote sai pelos lotes informados em `lotes` ({ item, seq, lotes }) ou, sem eles, pelos
 *     separados no lote (lotes_series_comp_lote.QTDE_SEPARADA, separação do desktop) quando somam a quantidade e têm
 *     saldo no setor (senão a tela pergunta, com os separados como sugestão); não há
 *     escolha automática (o desktop exige a separação manual de componente com lote, CadLote.pas 2324);
 *   - produto montado que controla lote entra pelos lotes informados em `lotes` ({ item, tipo: 'P', lotes }), como a
 *     distribuição do desktop (u_InsereLoteSerie com PRODUCAO);
 *   - faltando lote: 422 com lotes_necessarios [{ tipo, ent_sai, item, seq, produto, descricao, quantidade, setor, lotes }];
 *   - depois de movimentar: lotes_series_comp_lote.QTDE_MONTADA e lotes_series_lote (pela rotina de lotes).
 * Movimentos com CHAVE_MVTO = lote e LOTE_MONTAGEM_ID = lote. Saída que deixaria um setor negativo é recusada (422)
 * quando a empresa não permite estoque negativo. Lote já finalizado: 409. Nada é gravado em caso de erro.
 * ------------------------------------------------------------------------------------------------------------------ */

async function unidadeBase(q, PUB_, produto) {
  // Como o desktop: a unidade de fator 1; sem ela, a de entrada
  const [u] = await q(`SELECT ITEM, TRIM(SIGLA) SIGLA, FATOR_QTDE, FATOR_VAL FROM ${PUB_}.unid_prod WHERE PRODUTO = :produto
    ORDER BY (ROUND(FATOR_QTDE, 6) = 1 AND ROUND(FATOR_VAL, 6) = 1) DESC, (PADR_ENT = 'S') DESC, ITEM LIMIT 1`, { produto });
  return u ? { itemUnid: Number(u.ITEM) || 0, unidade: u.SIGLA || "UN", fatorQtde: Number(u.FATOR_QTDE) || 1, fatorVal: Number(u.FATOR_VAL) || 1 } : { itemUnid: 0, unidade: "UN", fatorQtde: 1, fatorVal: 1 };
}

module.exports.efetivar = async function (req, res) {
  try {
    if (!(await exigir(req, res, P.FINALIZAR, "finalizar lotes de montagem"))) return;
    const codigo = pk(req.params.id);
    if (!(await lerLote(req, codigo))) throw naoEncontrado(codigo);
    const composicao = Array.isArray(req.body && req.body.composicao) ? req.body.composicao : [];
    const PRI_ = PRI();
    const PUB_ = PUB();
    const { dia, hora } = agora();

    const resultado = await dbPrincipal.transaction(async (transaction) => {
      const q = (sql, replacements = {}) => dbPrincipal.query(sql, { replacements, type: "SELECT", transaction });
      const exec = (sql, replacements = {}) => dbPrincipal.query(sql, { replacements, transaction });

      const [lote] = await q(`SELECT CODIGO, SITUACAO, ORIGEM FROM ${PRI_}.cad_lote WHERE CODIGO = :codigo FOR UPDATE`, { codigo });
      if (!lote) throw new ErroLote(404, `Lote de montagem ${codigo} não encontrado.`);
      if (lote.SITUACAO !== "A") throw new ErroLote(409, `O lote de montagem ${codigo} já está finalizado: o estoque já foi movimentado.`);
      const setor = Number(lote.ORIGEM) || 0;
      if (!setor) throw new ErroLote(422, "O lote de montagem não tem setor de estoque: informe o setor antes de finalizar.");

      const produtos = await q(`SELECT ITEM, PRODUTO, QTDE, PRODUZIDO FROM ${PRI_}.pro_lote WHERE LOTE = :codigo ORDER BY ITEM`, { codigo });
      if (!produtos.length) throw new ErroLote(422, "O lote de montagem não tem produtos.");

      // Composição informada na finalização: substitui a do item (só item sem produção)
      const porItem = new Map();
      const alvoDe = (item) => {
        const alvo = produtos.find((p) => Number(p.ITEM) === Number(item));
        if (!alvo) throw new ErroLote(422, `O item ${item} não está no lote.`);
        if (Number(alvo.PRODUZIDO) > 0) throw new ErroLote(422, `O item ${item} já tem produção: a composição dele não pode mudar.`);
        return alvo;
      };
      for (const item of (Array.isArray(req.body && req.body.itens_composicao) ? req.body.itens_composicao : [])) porItem.set(alvoDe(item).ITEM, []);
      for (const c of composicao) {
        const alvo = c.item ? alvoDe(c.item) : alvoDe((produtos.find((p) => Number(p.PRODUTO) === Number(c.produto)) || {}).ITEM || c.produto);
        const quantidade = Number(String(c.quantidade ?? "").replace(",", "."));
        if (!(Number(c.subproduto) > 0) || !(quantidade >= 0)) throw new ErroLote(422, `Componente inválido na composição do produto ${alvo.PRODUTO}.`);
        if (!porItem.has(alvo.ITEM)) porItem.set(alvo.ITEM, []);
        if (quantidade > 0) porItem.get(alvo.ITEM).push({ subproduto: Number(c.subproduto), quantidade });
      }
      for (const [item, lista] of porItem) {
        await exec(`DELETE FROM ${PRI_}.comp_lote WHERE LOTE = :codigo AND ITEM = :item`, { codigo, item });
        let seq = 0;
        for (const c of lista) {
          await exec(`INSERT INTO ${PRI_}.comp_lote (LOTE, ITEM, SEQ, SUBPRODUTO, QUANTIDADE, QTDE_SEPARADA, QTDE_MONTADA) VALUES (:codigo, :item, :seq, :sub, :qtd, 0, 0)`,
            { codigo, item, seq: ++seq, sub: c.subproduto, qtd: c.quantidade });
        }
      }

      // Lotes/séries: produtos que controlam, lotes informados e lotes separados no lote (desktop)
      const informados = Array.isArray(req.body && req.body.lotes) ? req.body.lotes : [];
      const informadoDe = (tipo, item, seq) => {
        const x = informados.find((l) => String(l.tipo || "PU").toUpperCase() === tipo && Number(l.item) === Number(item) && (tipo === "P" || Number(l.seq) === Number(seq)));
        return x && Array.isArray(x.lotes) && x.lotes.length ? x.lotes : null;
      };
      const separados = await q(`SELECT ITEM, SEQ, LOTE_SERIE, QTDE_SEPARADA FROM ${PRI_}.lotes_series_comp_lote WHERE LOTE = :codigo AND QTDE_SEPARADA > 0 ORDER BY LOTE_SERIE`, { codigo });
      const controlaCache = new Map();
      const controla = async (produto) => {
        if (!controlaCache.has(produto)) {
          const [cp] = await q(`SELECT TRIM(DESCRICAO) DESCRICAO, CONTR_LOTE_SERIE FROM ${PUB_}.cad_prod WHERE CODIGO = :produto`, { produto });
          controlaCache.set(produto, { controla: !!cp && String(cp.CONTR_LOTE_SERIE || "").toUpperCase() === "S", descricao: cp ? cp.DESCRICAO : "" });
        }
        return controlaCache.get(produto);
      };
      const pendentes = [];
      const lotesComponentes = [];
      const lotesAcabados = [];

      const movimentos = [];
      let itemPu = 0;
      for (const p of produtos) {
        const qtde = Number(p.QTDE) || 0;
        const falta = n7(qtde - (Number(p.PRODUZIDO) || 0));
        let comps = await q(`SELECT SEQ, SUBPRODUTO, QUANTIDADE, IFNULL(QTDE_MONTADA, 0) QTDE_MONTADA FROM ${PRI_}.comp_lote WHERE LOTE = :codigo AND ITEM = :item ORDER BY SEQ`, { codigo, item: p.ITEM });
        if (!comps.length && !porItem.has(p.ITEM) && qtde > 0) {
          // Sem composição no lote: a engenharia do produto × quantidade, gravada no lote (o já produzido conta como montado)
          const eng = await q(`SELECT SUBPRODUTO, QUANTIDADE FROM ${PUB_}.com_prod WHERE PRODUTO = :produto ORDER BY SEQ`, { produto: p.PRODUTO });
          let seq = 0;
          for (const e of eng) {
            await exec(`INSERT INTO ${PRI_}.comp_lote (LOTE, ITEM, SEQ, SUBPRODUTO, QUANTIDADE, QTDE_SEPARADA, QTDE_MONTADA) VALUES (:codigo, :item, :seq, :sub, :qtd, 0, :montada)`,
              { codigo, item: p.ITEM, seq: ++seq, sub: e.SUBPRODUTO, qtd: n7(Number(e.QUANTIDADE) * qtde), montada: n7(Number(e.QUANTIDADE) * (Number(p.PRODUZIDO) || 0)) });
          }
          comps = await q(`SELECT SEQ, SUBPRODUTO, QUANTIDADE, IFNULL(QTDE_MONTADA, 0) QTDE_MONTADA FROM ${PRI_}.comp_lote WHERE LOTE = :codigo AND ITEM = :item ORDER BY SEQ`, { codigo, item: p.ITEM });
        }
        const base = { chave: codigo, setor, dia, hora, complemento: `Lote de montagem: ${codigo}`, colunas: { LOTE_MONTAGEM_ID: codigo } };
        if (falta > 0) {
          const movP = { ...base, ...(await unidadeBase(q, PUB_, p.PRODUTO)), item: Number(p.ITEM), tipo: "P", entSai: "E", produto: Number(p.PRODUTO), quantidade: falta, documento: { tipo: "LOTE_MONTAGEM", chave: codigo, item: Number(p.ITEM) } };
          const cP = await controla(Number(p.PRODUTO));
          if (cP.controla) {
            const lotes = informadoDe("P", p.ITEM);
            if (lotes) { movP.lotes = lotes; lotesAcabados.push({ item: Number(p.ITEM), indice: movimentos.length }); } else pendentes.push({ tipo: "acabado", ent_sai: "E", item: Number(p.ITEM), produto: Number(p.PRODUTO), descricao: cP.descricao, unidade: movP.unidade, quantidade: falta, setor, lotes: [] });
          }
          movimentos.push(movP);
        }
        for (const c of comps) {
          const quantidade = n7((Number(c.QUANTIDADE) || 0) - (Number(c.QTDE_MONTADA) || 0));
          if (!(quantidade > 0)) continue;
          itemPu++;
          const movPu = { ...base, ...(await unidadeBase(q, PUB_, c.SUBPRODUTO)), item: itemPu, tipo: "PU", entSai: "S", produto: Number(c.SUBPRODUTO), quantidade, documento: { tipo: "LOTE_MONTAGEM", chave: codigo, item: Number(p.ITEM) } };
          const cC = await controla(Number(c.SUBPRODUTO));
          if (cC.controla) {
            let lotes = informadoDe("PU", p.ITEM, c.SEQ);
            if (!lotes) {
              const sep = separados.filter((x) => Number(x.ITEM) === Number(p.ITEM) && Number(x.SEQ) === Number(c.SEQ)).map((x) => ({ lote_serie: Number(x.LOTE_SERIE), quantidade: Number(x.QTDE_SEPARADA) }));
              const soma = Math.round(sep.reduce((t, x) => t + x.quantidade, 0) * 1e7) / 1e7;
              // Separados no lote (desktop) valem quando somam a quantidade e ainda têm saldo no setor; senão a tela pergunta
              let comSaldo = sep.length > 0;
              if (sep.length) {
                const saldos = await q(`SELECT LOTE_SERIE, ESTOQUE FROM ${PRI_}.lote_serie_setor WHERE SETOR = :setor AND LOTE_SERIE IN (:ids)`, { setor, ids: sep.map((x) => x.lote_serie) });
                comSaldo = sep.every((x) => { const l = saldos.find((y) => Number(y.LOTE_SERIE) === x.lote_serie); return l && Number(l.ESTOQUE) + 0.0000001 >= x.quantidade; });
              }
              if (sep.length && comSaldo && Math.abs(soma - quantidade) < 0.000001) lotes = sep;
              else pendentes.push({ tipo: "componente", ent_sai: "S", item: Number(p.ITEM), seq: Number(c.SEQ), produto: Number(c.SUBPRODUTO), descricao: cC.descricao, unidade: movPu.unidade, quantidade, setor, lotes: sep.map((x) => ({ lote_serie_id: x.lote_serie, quantidade: x.quantidade })) });
            }
            if (lotes) { movPu.lotes = lotes; lotesComponentes.push({ item: Number(p.ITEM), seq: Number(c.SEQ), lotes }); }
          }
          movimentos.push(movPu);
        }
      }
      if (pendentes.length) {
        const partes = pendentes.map((x) => `${x.tipo === "acabado" ? "do produto montado" : "do componente"} ${x.produto} - ${x.descricao} (${x.quantidade})`);
        throw new ErroLote(422, `Para finalizar, informe os lotes/séries ${partes.join("; ")}.`, { lotes_necessarios: pendentes });
      }

      const gravados = movimentos.length ? await estoque.movimentarVarios(movimentos, { transaction, req }) : [];
      // Lotes usados dos componentes e lotes do produto montado (lotes_series_comp_lote e lotes_series_lote), pela rotina de lotes
      if (lotesComponentes.length || lotesAcabados.length) {
        await estoque.concluirLotesMontagem({
          lote: codigo,
          componentes: lotesComponentes.map((c) => ({ ...c, lotes: c.lotes.map((l) => ({ lote_serie: l.lote_serie ?? l.lote_serie_id ?? l.loteSerie, quantidade: l.quantidade })) })),
          acabados: lotesAcabados.map((a) => ({ item: a.item, lotes: gravados[a.indice].lotes || [] })),
        }, { transaction, req });
      }

      await exec(`UPDATE ${PRI_}.pro_lote SET PRODUZIDO = QTDE WHERE LOTE = :codigo`, { codigo });
      await exec(`UPDATE ${PRI_}.comp_lote SET QTDE_MONTADA = QUANTIDADE, QTDE_SEPARADA = 0 WHERE LOTE = :codigo`, { codigo });
      await exec(`UPDATE ${PRI_}.cad_lote SET SITUACAO = 'F', DATA_FECHAMENTO = :dia, HORA_FECHAMENTO = :hora WHERE CODIGO = :codigo`, { codigo, dia, hora });
      return { movimentos, gravados };
    });

    const entradas = resultado.movimentos.filter((m) => m.tipo === "P").length;
    const saidas = resultado.movimentos.length - entradas;
    await auditoria.registrar(req, {
      tabela: "cad_lote", entidade: "Lote de montagem", registroId: codigo, acao: "A",
      rotulos: { situacao: "Situação", movimentos: "Movimentos de estoque" },
      antes: { situacao: "Aberto", movimentos: "" }, depois: { situacao: "Finalizado", movimentos: `${entradas} entrada(s) e ${saidas} saída(s)` },
      descricao: `finalização do lote ${codigo}`,
    });
    const message = resultado.movimentos.length
      ? `Lote de montagem ${codigo} finalizado: ${entradas} produto(s) montado(s) e ${saidas} componente(s) baixado(s) no estoque.`
      : `Lote de montagem ${codigo} finalizado. Tudo já estava produzido: nenhum movimento de estoque foi gerado.`;
    res.json({ success: true, message, entradas, saidas });
  } catch (erro) {
    if (erro instanceof ErroLote) return res.status(erro.status).json({ success: false, message: erro.message, ...erro.extra });
    if (estoque.responderErro(res, erro)) return;
    console.error("Erro ao finalizar o lote de montagem:", erro);
    res.status(500).json({ success: false, message: "Não foi possível finalizar o lote de montagem agora. Nada foi gravado." });
  }
};

module.exports.PERMISSOES = P;
module.exports._teste = { prepararGravacao, bloqueioExclusao, condicaoVisivel, retrato, ErroLote, lerLote, composicaoDoPedido };
// Usados pela Necessidade de montagem (controllers/compra/necessidade_montagem.js)
module.exports.interno = { lerProdutos, engenharia, composicaoDoPedido, parametrosEmpresa, P, caminho, CAMINHO_PERMISSAO, NOMES_PERMISSAO };
