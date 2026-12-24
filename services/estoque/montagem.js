const { QueryTypes } = require('sequelize');
const dbPrincipal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const estoque = require('./movimento');
const lotesConsultas = require('./lotes_consultas');

/*
 * SERVIÇO DE MONTAGEM (lote de montagem: principal.cad_lote, pro_lote, comp_lote). Genérico: usado pela tela Compras e
 * Estoque > Lotes de montagem (controllers/compra/lote_montagem.js, com as opções padrão) e por rotinas que montam
 * produtos sozinhas (ex.: produção automática de um módulo instalado). Documentação: docs/estoque/servico_montagem.md.
 *
 * Tudo roda na TRANSAÇÃO DE QUEM CHAMA (opcoes.transaction, obrigatória; opcoes.req vai para o log de estoque). O
 * serviço não confere permissão nem grava auditoria: isso é do chamador. O saldo muda só pela rotina única de estoque
 * (services/estoque/movimento.js) e os vínculos de lote/série só por ela (concluirLotesMontagem / estornarLotesMontagem).
 *
 *   await abrirLote({ setor, usuario, automatico, data, hora }, opcoes)          → { codigo, setor, automatico }
 *   await incluirItem(lote, { item?, produto, quantidade, pedido, sequencia, observacao, composicao? }, opcoes)
 *                                                                                → { item, produto, quantidade, composicao }
 *   await montarItem(lote, item, opcoes) / montarItens(lote, [item] | null, opcoes)
 *                                                → { movimentos, lotes, avisos, pendencias, custo, itens }
 *   await baixarPendentes(lote, opcoes)          baixa o que ficou pendente dos componentes dos itens já montados
 *   await fecharLote(lote, { conferirPendentes = true, aceitarPendentes = false, dia, hora }, opcoes)
 *   await estornarItem(lote, item, { removerItem = false, permitirFinalizado = false }, opcoes)
 *                                                desfaz a montagem do item (estorna os movimentos P/PU dele)
 *   await travarLote(lote, opcoes)               SELECT ... FOR UPDATE do cabeçalho → { codigo, situacao, setor }
 *   composicaoDoPedido(pares, t) / engenharia(ids, t)   composição do item do pedido (comp_orca) e da engenharia (com_prod)
 *   registrarOrigem('F', 'texto') / descricaoOrigem(letra)   nome da rotina que gera lotes automáticos (mensagens)
 *   await temColunaAutomatico(t)                 a base tem cad_lote.AUTOMATICO (script_lote_montagem_automatico.sql)?
 *
 * `lote` é o código ou o objeto devolvido por abrirLote/travarLote.
 *
 * Opções da montagem (montarItem, montarItens, baixarPendentes) — o padrão é o comportamento da tela:
 *   lotes: [{ tipo: 'P', item, lotes } | { tipo: 'PU', item, seq, lotes }]   lotes/séries informados (tela)
 *   escolherLotes: null | 'FEFO'   null = só os informados ou os separados no lote (desktop); 'FEFO' = escolhe dentro da
 *                                  transação, depois da trava do produto no setor (validade mais próxima primeiro)
 *   aceitarVencido: true           false = FEFO sem os vencidos (dataReferencia, padrão hoje) e lote vencido informado 422
 *   permitirPendente: false        false = tudo ou nada (falta de estoque ou de lote = 422, nada gravado); true = baixa o
 *                                  que houver, o resto fica pendente em comp_lote (QTDE_MONTADA < QUANTIDADE) e o
 *                                  produto montado entra assim mesmo. Lote nunca fica negativo; produto sem lote segue
 *                                  "Estoque negativo > Permitir?" da empresa (empresas.ESTOQUE_ZERADO)
 *   gravarCusto: false             true = baixa pelo custo médio de cada componente e entrada do montado pela soma dos
 *                                  componentes ÷ quantidade (VALOR_UNITARIO e CUSTO_MEDIO do movimento). O custo médio
 *                                  do cadastro do montado NÃO é recalculado
 *   usarSeparados: true            lotes separados no lote pelo desktop (lotes_series_comp_lote.QTDE_SEPARADA)
 *   dia, hora                      data e hora dos movimentos (padrão: agora)
 *
 * Movimentos: CHAVE_MVTO = lote e LOTE_MONTAGEM_ID = lote; entrada P/E com ITEM = item do pro_lote; saída PU/S com
 * ITEM = item × 1000 + seq do componente (único no lote: o estorno e as consultas separam as montagens de cada item).
 * Uma baixa pendente posterior do mesmo componente usa o próximo número livre do bloco do item (item × 1000 + 1..999).
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const numero = (v) => Number(v) || 0;
const n7 = (v) => Math.round(numero(v) * 1e7) / 1e7;
const qtd = (v) => numero(v).toLocaleString('pt-BR', { maximumFractionDigits: 7 });
const p2 = (n) => String(n).padStart(2, '0');
const agora = () => {
	const d = new Date();
	return { dia: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`, hora: `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}` };
};
const BLOCO = 1000;

class ErroMontagem extends Error {
	constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

function transacao(opcoes) {
	if (!opcoes || !opcoes.transaction) throw new Error('services/estoque/montagem: informe opcoes.transaction (a transação de quem chama).');
	return opcoes.transaction;
}

const q = (t, sql, replacements = {}) => dbPrincipal.query(sql, { replacements, type: 'SELECT', transaction: t });
const exec = (t, sql, replacements = {}) => dbPrincipal.query(sql, { replacements, transaction: t });
const codigoDe = (lote) => numero(lote && typeof lote === 'object' ? lote.codigo : lote);

/* ------------------------------------------------------------------ lote automático */

// Rotinas que geram lote automático (cad_lote.AUTOMATICO = letra): o módulo registra o nome que aparece nas mensagens
const ORIGENS = { S: 'rotina automática do sistema' };

function registrarOrigem(letra, descricao) {
	const l = String(letra || '').trim().toUpperCase();
	if (!/^[A-Z]$/.test(l)) throw new Error('registrarOrigem: a marca do lote automático é uma letra (A-Z).');
	ORIGENS[l] = String(descricao || '').trim() || ORIGENS[l] || `rotina ${l}`;
}

function descricaoOrigem(letra) {
	const l = String(letra || '').trim().toUpperCase();
	return l ? ORIGENS[l] || `rotina automática (${l})` : '';
}

const cacheColuna = bancoEmpresa.porEmpresa(() => ({}));

/** A base tem cad_lote.AUTOMATICO? (cache por empresa; "não" é consultado de novo depois de 1 minuto). */
async function temColunaAutomatico(transaction = null) {
	const c = cacheColuna();
	if (c.valor === true || (c.valor === false && Date.now() - c.quando < 60000)) return c.valor;
	let existe = false;
	try {
		const [r] = await dbPrincipal.query(`SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'cad_lote' AND COLUMN_NAME = 'AUTOMATICO'`,
			{ type: QueryTypes.SELECT, replacements: { banco: `${bancoEmpresa.prefixo()}_principal` }, transaction });
		existe = numero(r && r.n) > 0;
	} catch (e) {
		existe = false;
	}
	c.valor = existe;
	c.quando = Date.now();
	return existe;
}

/** Marca de lote automático do lote (letra) ou '' (base sem a coluna ou lote da tela). */
async function marcaAutomatico(codigo, transaction = null) {
	if (!(await temColunaAutomatico(transaction))) return '';
	const [l] = await dbPrincipal.query(`SELECT AUTOMATICO FROM ${PRI()}.cad_lote WHERE CODIGO = :codigo`, { type: QueryTypes.SELECT, replacements: { codigo: numero(codigo) }, transaction }).catch(() => []);
	return String((l && l.AUTOMATICO) || '').trim().toUpperCase();
}

/* ------------------------------------------------------------------ composição */

/** Composição da engenharia (com_prod) por unidade do produto montado: Map(produto => [{ subproduto, quantidade }]). */
async function engenharia(ids, transaction = null) {
	const lista = [...new Set(ids.map(numero).filter(Boolean))];
	if (!lista.length) return new Map();
	const linhas = await dbPrincipal.query(`SELECT c.PRODUTO produto, c.SEQ seq, c.SUBPRODUTO subproduto, c.QUANTIDADE quantidade FROM ${PUB()}.com_prod c
    WHERE c.PRODUTO IN (:lista) ORDER BY c.PRODUTO, c.SEQ`, { type: QueryTypes.SELECT, replacements: { lista }, transaction });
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
async function composicaoDoPedido(pares, transaction = null) {
	const validos = (pares || []).map((p) => ({ pedido: numero(p.pedido), sequencia: numero(p.sequencia) })).filter((p) => p.pedido > 0 && p.sequencia > 0);
	if (!validos.length) return new Map();
	const quero = new Set(validos.map((p) => `${p.pedido}:${p.sequencia}`));
	const pedidos = [...new Set(validos.map((p) => p.pedido))];
	const consultar = (sql, replacements) => dbPrincipal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
	const [itens, comp] = await Promise.all([
		consultar(`SELECT po.ORCAMENTO pedido, po.SEQUENCIA sequencia, po.PRODUTO produto FROM ${PRI()}.pro_orca po WHERE po.ORCAMENTO IN (:pedidos)`, { pedidos }),
		consultar(`SELECT co.ORCAMENTO pedido, co.SEQUENCIA sequencia, co.SEQ seq, co.SUBPRODUTO subproduto, co.QUANTIDADE quantidade,
        po.QUANTIDADE * IF(po.FATOR_QTDE > 0, po.FATOR_QTDE, 1) total_item
      FROM ${PRI()}.comp_orca co JOIN ${PRI()}.pro_orca po ON po.ORCAMENTO = co.ORCAMENTO AND po.SEQUENCIA = co.SEQUENCIA
      WHERE co.ORCAMENTO IN (:pedidos) AND co.SUBPRODUTO > 0 ORDER BY co.ORCAMENTO, co.SEQUENCIA, co.SEQ`, { pedidos }),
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

/* ------------------------------------------------------------------ lote e itens */

/** Trava o cabeçalho do lote (FOR UPDATE) e devolve { codigo, situacao, setor }; 404 quando não existe. */
async function travarLote(lote, opcoes = {}) {
	const t = transacao(opcoes);
	const codigo = codigoDe(lote);
	const [l] = await q(t, `SELECT CODIGO, SITUACAO, ORIGEM FROM ${PRI()}.cad_lote WHERE CODIGO = :codigo FOR UPDATE`, { codigo });
	if (!l) throw new ErroMontagem(404, `Lote de montagem ${codigo} não encontrado.`);
	return { codigo, situacao: l.SITUACAO, setor: numero(l.ORIGEM) };
}

/**
 * Abre um lote de montagem (SITUACAO 'A') no setor de estoque. automatico: letra da rotina que gerou o lote (true = 'S';
 * a tela não altera, finaliza, reabre nem exclui lote automático). data/hora: padrão agora.
 */
async function abrirLote({ setor, usuario = 0, automatico = null, data, hora } = {}, opcoes = {}) {
	const t = transacao(opcoes);
	setor = numero(setor);
	if (!setor) throw new ErroMontagem(422, 'Informe o setor de estoque do lote de montagem.');
	const marca = automatico ? (automatico === true ? 'S' : String(automatico).trim().toUpperCase()) : '';
	if (marca && !/^[A-Z]$/.test(marca)) throw new ErroMontagem(422, 'A marca de lote automático deve ser uma letra (A a Z).');
	const [s] = await q(t, `SELECT CODIGO codigo, TRIM(NOME) nome, IF(ATIVO = 'N', 'N', 'S') ativo FROM ${PRI()}.setores WHERE CODIGO = :setor`, { setor });
	if (!s) throw new ErroMontagem(422, `O setor ${setor} não existe.`);
	if (s.ativo === 'N') throw new ErroMontagem(422, `O setor ${setor} - ${s.nome || ''} está inativo: escolha um setor ativo.`);
	if (marca && !(await temColunaAutomatico(t))) {
		throw new ErroMontagem(503, 'O lote de montagem automático ainda não está disponível nesta base: falta aplicar o script scripts_banco/script_lote_montagem_automatico.sql (coluna cad_lote.AUTOMATICO). Avise o suporte. Nada foi gravado.');
	}
	const momento = agora();
	const replacements = { data: data || momento.dia, hora: hora || momento.hora, usuario: numero(usuario), setor };
	let sql = `INSERT INTO ${PRI()}.cad_lote (DATA_ABERTURA, HORA_ABERTURA, FATUR_ENTRADA, FATUR_SAIDA, USUARIO, SITUACAO, ORIGEM)
        VALUES (:data, :hora, 0, 0, :usuario, 'A', :setor)`;
	if (marca) {
		sql = `INSERT INTO ${PRI()}.cad_lote (DATA_ABERTURA, HORA_ABERTURA, FATUR_ENTRADA, FATUR_SAIDA, USUARIO, SITUACAO, ORIGEM, AUTOMATICO)
        VALUES (:data, :hora, 0, 0, :usuario, 'A', :setor, :automatico)`;
		replacements.automatico = marca;
	}
	const [id] = await dbPrincipal.query(sql, { replacements, type: QueryTypes.INSERT, transaction: t });
	return { codigo: numero(id), setor, automatico: marca || null };
}

/**
 * Inclui um produto a montar no lote (pro_lote + comp_lote). composicao: [{ subproduto, quantidade (total do item),
 * separada? }]; sem ela, a do item do pedido (comp_orca, com pedido e sequência) ou a da engenharia × quantidade.
 * item: número do item (padrão: o próximo do lote). criarMontagem: ao finalizar o lote, os componentes saem do pedido e o
 * produto entra no lugar deles (services/vendas/criar_montagem.js).
 */
async function incluirItem(lote, { item = 0, produto, quantidade, pedido = 0, sequencia = 0, observacao = '', composicao, criarMontagem = false } = {}, opcoes = {}) {
	const t = transacao(opcoes);
	const codigo = codigoDe(lote);
	produto = numero(produto);
	quantidade = n7(quantidade);
	pedido = numero(pedido);
	sequencia = pedido ? numero(sequencia) : 0;
	if (!codigo) throw new ErroMontagem(422, 'Informe o lote de montagem.');
	if (!produto) throw new ErroMontagem(422, 'Informe o produto a montar.');
	if (!(quantidade > 0)) throw new ErroMontagem(422, `A quantidade do produto ${produto} deve ser maior que zero.`);

	let comp;
	if (Array.isArray(composicao)) {
		comp = composicao.map((c) => ({ subproduto: numero(c.subproduto), quantidade: n7(c.quantidade), separada: n7(c.separada) }))
			.filter((c) => c.subproduto > 0 && c.quantidade > 0);
	} else {
		const doPedido = pedido && sequencia ? await composicaoDoPedido([{ pedido, sequencia }], t) : new Map();
		const ip = doPedido.get(`${pedido}:${sequencia}`);
		const base = ip && ip.produto === produto && ip.componentes.length ? ip.componentes : ((await engenharia([produto], t)).get(produto) || []);
		comp = base.map((c) => ({ subproduto: c.subproduto, quantidade: n7(c.quantidade * quantidade), separada: 0 })).filter((c) => c.quantidade > 0);
	}
	if (comp.some((c) => c.subproduto === produto)) throw new ErroMontagem(422, `O produto ${produto} não pode ser componente dele mesmo.`);

	item = numero(item);
	if (!item) {
		const [mx] = await q(t, `SELECT IFNULL(MAX(ITEM), 0) n FROM ${PRI()}.pro_lote WHERE LOTE = :codigo`, { codigo });
		item = numero(mx && mx.n) + 1;
	}
	const obs = String(observacao ?? '').trim().slice(0, 255);
	await exec(t, `INSERT INTO ${PRI()}.pro_lote (LOTE, ITEM, PEDIDO, SEQUENCIA, PRODUTO, QTDE, PRODUZIDO, OBSERVACAO, CRIAR_MONTAGEM)
        VALUES (:codigo, :item, :pedido, :seq, :produto, :qtde, 0, :obs, :criar)`, { codigo, item, produto, qtde: quantidade, pedido, seq: sequencia, obs, criar: criarMontagem ? 'S' : 'N' });
	let seq = 0;
	for (const c of comp) {
		await exec(t, `INSERT INTO ${PRI()}.comp_lote (LOTE, ITEM, SEQ, SUBPRODUTO, QUANTIDADE, QTDE_SEPARADA, QTDE_MONTADA) VALUES (:codigo, :item, :seq, :sub, :qtd, :sep, 0)`,
			{ codigo, item, seq: ++seq, sub: c.subproduto, qtd: c.quantidade, sep: c.separada || 0 });
	}
	return { item, produto, quantidade, composicao: comp.map((c, i) => ({ seq: i + 1, subproduto: c.subproduto, quantidade: c.quantidade })) };
}

/* ------------------------------------------------------------------ montar */

async function unidadeBase(t, produto) {
	// Como o desktop: a unidade de fator 1; sem ela, a de entrada
	const [u] = await q(t, `SELECT ITEM, TRIM(SIGLA) SIGLA, FATOR_QTDE, FATOR_VAL FROM ${PUB()}.unid_prod WHERE PRODUTO = :produto
    ORDER BY (ROUND(FATOR_QTDE, 6) = 1 AND ROUND(FATOR_VAL, 6) = 1) DESC, (PADR_ENT = 'S') DESC, ITEM LIMIT 1`, { produto });
	return u ? { itemUnid: Number(u.ITEM) || 0, unidade: u.SIGLA || 'UN', fatorQtde: Number(u.FATOR_QTDE) || 1, fatorVal: Number(u.FATOR_VAL) || 1 } : { itemUnid: 0, unidade: 'UN', fatorQtde: 1, fatorVal: 1 };
}

const lerComposicao = (t, codigo, item) => q(t, `SELECT SEQ, SUBPRODUTO, QUANTIDADE, IFNULL(QTDE_MONTADA, 0) QTDE_MONTADA FROM ${PRI()}.comp_lote WHERE LOTE = :codigo AND ITEM = :item ORDER BY SEQ`, { codigo, item });

/** ITEM do movimento PU: item × 1000 + seq; ocupado (baixa pendente posterior), o próximo livre do bloco do item. */
function itemDoComponente(usados, item, seq) {
	const base = item * BLOCO + seq;
	if (!usados || !usados.has(base)) {
		if (usados) usados.add(base);
		return base;
	}
	for (let k = 1; k < BLOCO; k++) {
		const n = item * BLOCO + ((seq + k - 1) % (BLOCO - 1)) + 1;
		if (!usados.has(n)) { usados.add(n); return n; }
	}
	throw new ErroMontagem(422, `O item ${item} do lote passou do limite de ${BLOCO - 1} baixas de componentes.`);
}

const lotesDoMov = (lotes) => (lotes || []).map((l) => ({ lote_serie: numero(l.lote_serie ?? l.lote_serie_id ?? l.loteSerie ?? l.id), quantidade: n7(l.quantidade) }));

/**
 * Monta os itens do lote (todos, com itens = null) numa única gravação: entrada do que falta produzir de cada item e
 * saída do que falta montar de cada componente. Ver as opções no topo do arquivo.
 */
async function montarItens(lote, itens = null, opcoes = {}) {
	const t = transacao(opcoes);
	const cab = await travarLote(lote, opcoes);
	const codigo = cab.codigo;
	if (cab.situacao !== 'A') throw new ErroMontagem(409, `O lote de montagem ${codigo} já está finalizado: o estoque já foi movimentado.`);
	const setor = cab.setor;
	if (!setor) throw new ErroMontagem(422, 'O lote de montagem não tem setor de estoque: informe o setor antes de finalizar.');
	const momento = agora();
	const dia = opcoes.dia || momento.dia;
	const hora = opcoes.hora || momento.hora;
	const fefo = String(opcoes.escolherLotes || '').toUpperCase() === 'FEFO';
	const aceitarVencido = opcoes.aceitarVencido !== false;
	const permitirPendente = opcoes.permitirPendente === true;
	const somenteComponentes = opcoes.somenteComponentes === true;
	const dataReferencia = opcoes.dataReferencia || dia;

	let produtos = await q(t, `SELECT ITEM, PRODUTO, QTDE, PRODUZIDO FROM ${PRI()}.pro_lote WHERE LOTE = :codigo ORDER BY ITEM`, { codigo });
	if (Array.isArray(itens)) {
		const pedidos = itens.map(numero);
		const faltam = pedidos.filter((i) => !produtos.some((p) => numero(p.ITEM) === i));
		if (faltam.length) throw new ErroMontagem(422, `O item ${faltam.join(', ')} não está no lote de montagem ${codigo}.`);
		produtos = produtos.filter((p) => pedidos.includes(numero(p.ITEM)));
	} else if (!produtos.length) {
		throw new ErroMontagem(422, 'O lote de montagem não tem produtos.');
	}
	if (somenteComponentes) produtos = produtos.filter((p) => numero(p.PRODUZIDO) > 0);

	// Lotes informados e separados no lote (desktop)
	const informados = Array.isArray(opcoes.lotes) ? opcoes.lotes : [];
	const informadoDe = (tipo, item, seq) => {
		const x = informados.find((l) => String(l.tipo || 'PU').toUpperCase() === tipo && Number(l.item) === Number(item) && (tipo === 'P' || Number(l.seq) === Number(seq)));
		return x && Array.isArray(x.lotes) && x.lotes.length ? x.lotes : null;
	};
	const separados = opcoes.usarSeparados === false ? [] : await q(t, `SELECT ITEM, SEQ, LOTE_SERIE, QTDE_SEPARADA FROM ${PRI()}.lotes_series_comp_lote WHERE LOTE = :codigo AND QTDE_SEPARADA > 0 ORDER BY LOTE_SERIE`, { codigo });
	const cacheProduto = new Map();
	const controla = async (produto) => {
		if (!cacheProduto.has(produto)) {
			const [cp] = await q(t, `SELECT TRIM(DESCRICAO) DESCRICAO, CONTR_LOTE_SERIE FROM ${PUB()}.cad_prod WHERE CODIGO = :produto`, { produto });
			cacheProduto.set(produto, { controla: !!cp && String(cp.CONTR_LOTE_SERIE || '').toUpperCase() === 'S', descricao: cp ? cp.DESCRICAO : '' });
		}
		return cacheProduto.get(produto);
	};
	// Itens já usados pelos movimentos PU do lote (só quando pode haver baixa parcial: pendente ou escolha automática)
	let usados = null;
	if (permitirPendente || fefo || somenteComponentes) {
		const linhas = await q(t, `SELECT ITEM FROM ${PRI()}.mvto_produtos WHERE CHAVE_MVTO = :codigo AND TIPO = 'PU' AND LOTE_MONTAGEM_ID = :codigo`, { codigo });
		usados = new Set(linhas.map((l) => numero(l.ITEM)));
	}

	const necessarios = [];   // lotes que faltam informar (422)
	const avisos = [];
	const pendencias = [];
	const planos = [];        // { item, produto, falta, movP, comps: [{ seq, subproduto, restante, mov, controla, descricao, decidir }] }
	for (const p of produtos) {
		const item = numero(p.ITEM);
		const qtde = numero(p.QTDE);
		const falta = somenteComponentes ? 0 : n7(qtde - numero(p.PRODUZIDO));
		let comps = await lerComposicao(t, codigo, item);
		if (!comps.length && qtde > 0 && !somenteComponentes) {
			// Sem composição no lote: a engenharia do produto × quantidade, gravada no lote (o já produzido conta como montado)
			const eng = await q(t, `SELECT SUBPRODUTO, QUANTIDADE FROM ${PUB()}.com_prod WHERE PRODUTO = :produto ORDER BY SEQ`, { produto: p.PRODUTO });
			let seq = 0;
			for (const e of eng) {
				await exec(t, `INSERT INTO ${PRI()}.comp_lote (LOTE, ITEM, SEQ, SUBPRODUTO, QUANTIDADE, QTDE_SEPARADA, QTDE_MONTADA) VALUES (:codigo, :item, :seq, :sub, :qtd, 0, :montada)`,
					{ codigo, item, seq: ++seq, sub: e.SUBPRODUTO, qtd: n7(Number(e.QUANTIDADE) * qtde), montada: n7(Number(e.QUANTIDADE) * (Number(p.PRODUZIDO) || 0)) });
			}
			if (eng.length) comps = await lerComposicao(t, codigo, item);
		}
		const base = { chave: codigo, setor, dia, hora, complemento: `Lote de montagem: ${codigo}`, colunas: { LOTE_MONTAGEM_ID: codigo } };
		const plano = { item, produto: numero(p.PRODUTO), falta, movP: null, comps: [] };
		if (falta > 0) {
			const movP = { ...base, ...(await unidadeBase(t, p.PRODUTO)), item, tipo: 'P', entSai: 'E', produto: numero(p.PRODUTO), quantidade: falta, documento: { tipo: 'LOTE_MONTAGEM', chave: codigo, item } };
			const cP = await controla(numero(p.PRODUTO));
			if (cP.controla) {
				const lotes = informadoDe('P', item);
				if (lotes) movP.lotes = lotes;
				else necessarios.push({ tipo: 'acabado', ent_sai: 'E', item, produto: numero(p.PRODUTO), descricao: cP.descricao, unidade: movP.unidade, quantidade: falta, setor, lotes: [] });
			}
			plano.movP = movP;
		}
		for (const c of comps) {
			const restante = n7((Number(c.QUANTIDADE) || 0) - (Number(c.QTDE_MONTADA) || 0));
			if (!(restante > 0)) continue;
			const seq = numero(c.SEQ);
			const sub = numero(c.SUBPRODUTO);
			const mov = { ...base, ...(await unidadeBase(t, sub)), item: 0, tipo: 'PU', entSai: 'S', produto: sub, quantidade: restante, documento: { tipo: 'LOTE_MONTAGEM', chave: codigo, item } };
			const cC = await controla(sub);
			const comp = { seq, subproduto: sub, restante, mov, controla: cC.controla, descricao: cC.descricao, decidir: null };
			if (cC.controla) {
				let lotes = informadoDe('PU', item, seq);
				if (!lotes && opcoes.usarSeparados !== false) {
					const sep = separados.filter((x) => Number(x.ITEM) === item && Number(x.SEQ) === seq).map((x) => ({ lote_serie: Number(x.LOTE_SERIE), quantidade: Number(x.QTDE_SEPARADA) }));
					const soma = n7(sep.reduce((s, x) => s + x.quantidade, 0));
					// Separados no lote (desktop) valem quando somam a quantidade e ainda têm saldo no setor
					let comSaldo = sep.length > 0;
					if (sep.length) {
						const saldos = await q(t, `SELECT LOTE_SERIE, ESTOQUE FROM ${PRI()}.lote_serie_setor WHERE SETOR = :setor AND LOTE_SERIE IN (:ids)`, { setor, ids: sep.map((x) => x.lote_serie) });
						comSaldo = sep.every((x) => { const l = saldos.find((y) => Number(y.LOTE_SERIE) === x.lote_serie); return l && Number(l.ESTOQUE) + 0.0000001 >= x.quantidade; });
					}
					if (sep.length && comSaldo && Math.abs(soma - restante) < 0.000001) lotes = sep;
					else if (!fefo) necessarios.push({ tipo: 'componente', ent_sai: 'S', item, seq, produto: sub, descricao: cC.descricao, unidade: mov.unidade, quantidade: restante, setor, lotes: sep.map((x) => ({ lote_serie_id: x.lote_serie, quantidade: x.quantidade })) });
				} else if (!lotes && !fefo) {
					necessarios.push({ tipo: 'componente', ent_sai: 'S', item, seq, produto: sub, descricao: cC.descricao, unidade: mov.unidade, quantidade: restante, setor, lotes: [] });
				}
				if (lotes) mov.lotes = lotes;
				else if (fefo) comp.decidir = 'fefo';
			} else if (permitirPendente) {
				comp.decidir = 'saldo';
			}
			plano.comps.push(comp);
		}
		planos.push(plano);
	}
	if (necessarios.length) {
		const partes = necessarios.map((x) => `${x.tipo === 'acabado' ? 'do produto montado' : 'do componente'} ${x.produto} - ${x.descricao} (${x.quantidade})`);
		throw new ErroMontagem(422, `Para finalizar, informe os lotes/séries ${partes.join('; ')}.`, { lotes_necessarios: necessarios });
	}

	// Lote vencido informado, quando não é aceito
	if (!aceitarVencido) {
		const ids = [...new Set(planos.flatMap((pl) => pl.comps.filter((c) => c.mov.lotes).flatMap((c) => lotesDoMov(c.mov.lotes).map((l) => l.lote_serie))).filter(Boolean))];
		if (ids.length) {
			const linhas = await q(t, `SELECT CODIGO, TRIM(LOTE) LOTE, TRIM(SERIE) SERIE, IF(DATA_VALID > '1900-01-01', DATE_FORMAT(DATA_VALID, '%Y-%m-%d'), NULL) VALIDADE
        FROM ${PUB()}.lotes_series WHERE CODIGO IN (:ids)`, { ids });
			const vencidos = linhas.filter((l) => lotesConsultas.vencido(l.VALIDADE, dataReferencia));
			if (vencidos.length) {
				throw new ErroMontagem(422, `Lote vencido informado: ${vencidos.map((l) => `${l.LOTE || l.SERIE || l.CODIGO} (venceu em ${String(l.VALIDADE).split('-').reverse().join('/')})`).join(', ')}. Escolha outro lote.`,
					{ lotes_vencidos: vencidos.map((l) => numero(l.CODIGO)) });
			}
		}
	}

	// Escolha dentro da transação (FEFO e saldo para pendência): trava as linhas do setor antes de ler os saldos
	const decidir = planos.flatMap((pl) => pl.comps.filter((c) => c.decidir).map((c) => ({ pl, c })));
	if (decidir.length) {
		const pares = planos.flatMap((pl) => [...(pl.movP ? [{ produto: pl.produto, setor }] : []), ...pl.comps.map((c) => ({ produto: c.subproduto, setor }))]);
		await estoque.travarLinhas(pares, { transaction: t, req: opcoes.req });
		const usadoLote = new Map();    // lote_serie => quantidade já planejada nesta montagem
		const usadoProduto = new Map(); // produto => quantidade já planejada (produto sem lote)
		const faltaLotes = [];
		for (const { pl, c } of decidir) {
			if (c.decidir === 'fefo') {
				const saldos = await lotesConsultas.saldosNoSetor(c.subproduto, setor, t, { semVencidos: !aceitarVencido, dataReferencia, travar: true });
				const disponiveis = saldos.map((l) => ({ ...l, saldo: n7(numero(l.saldo) - (usadoLote.get(l.id) || 0)) })).filter((l) => l.saldo > 0);
				const sug = lotesConsultas.sugerirFefo(disponiveis, c.restante, { semVencidos: !aceitarVencido, dataReferencia });
				const vencidosComSaldo = aceitarVencido ? [] : (await lotesConsultas.saldosNoSetor(c.subproduto, setor, t)).filter((l) => lotesConsultas.vencido(l.validade, dataReferencia));
				if (vencidosComSaldo.length) avisos.push(`O componente ${c.subproduto} - ${c.descricao} tem lote vencido com saldo no setor (${vencidosComSaldo.map((l) => l.lote || l.serie || l.id).join(', ')}), que não foi usado.`);
				const baixar = n7(c.restante - sug.falta);
				if (sug.falta > 0) {
					if (!permitirPendente) {
						faltaLotes.push({ tipo: 'componente', ent_sai: 'S', item: pl.item, seq: c.seq, produto: c.subproduto, descricao: c.descricao, unidade: c.mov.unidade, quantidade: c.restante, setor, falta: sug.falta,
							lotes: sug.sugestao.map((s) => ({ lote_serie_id: s.id, quantidade: s.quantidade })) });
						continue;
					}
					pendencias.push({ item: pl.item, seq: c.seq, subproduto: c.subproduto, descricao: c.descricao, quantidade: sug.falta, motivo: 'sem saldo em lote no setor' });
				}
				sug.sugestao.forEach((s) => usadoLote.set(s.id, n7((usadoLote.get(s.id) || 0) + s.quantidade)));
				if (baixar > 0) { c.mov.quantidade = baixar; c.mov.lotes = sug.sugestao.map((s) => ({ lote_serie: s.id, quantidade: s.quantidade })); } else c.mov = null;
			} else {
				const sd = await estoque.saldoParaSaida({ produto: c.subproduto, setor, fatorQtde: c.mov.fatorQtde }, { transaction: t, req: opcoes.req });
				if (sd.permiteNegativo) continue;
				const disponivel = n7(Math.max(sd.saldo - (usadoProduto.get(c.subproduto) || 0), 0));
				if (disponivel + 0.0000001 >= c.restante) { usadoProduto.set(c.subproduto, n7((usadoProduto.get(c.subproduto) || 0) + c.restante)); continue; }
				pendencias.push({ item: pl.item, seq: c.seq, subproduto: c.subproduto, descricao: c.descricao, quantidade: n7(c.restante - disponivel), motivo: 'estoque insuficiente no setor (a empresa não permite estoque negativo)' });
				usadoProduto.set(c.subproduto, n7((usadoProduto.get(c.subproduto) || 0) + disponivel));
				if (disponivel > 0) c.mov.quantidade = disponivel; else c.mov = null;
			}
		}
		if (faltaLotes.length) {
			const partes = faltaLotes.map((x) => `${x.produto} - ${x.descricao}: faltam ${qtd(x.falta)} de ${qtd(x.quantidade)}`);
			throw new ErroMontagem(422, `Não há lote/série com saldo suficiente no setor para os componentes: ${partes.join('; ')}.`, { lotes_necessarios: faltaLotes });
		}
	}
	pendencias.forEach((x) => avisos.push(`Componente ${x.subproduto} - ${x.descricao} do item ${x.item}: ${qtd(x.quantidade)} ficou pendente (${x.motivo}).`));

	// Custo: baixa pelo custo médio do componente; entrada pela soma dos componentes ÷ quantidade (sem recalcular o
	// custo médio do cadastro do montado)
	const custo = {};
	if (opcoes.gravarCusto) {
		const ids = [...new Set(planos.flatMap((pl) => pl.comps.map((c) => c.subproduto)))];
		const linhas = ids.length ? await q(t, `SELECT CODIGO, CUSTO_MEDIO, ULT_CUSTO FROM ${PUB()}.cad_prod WHERE CODIGO IN (:ids)`, { ids }) : [];
		const custos = new Map(linhas.map((l) => [numero(l.CODIGO), { medio: numero(l.CUSTO_MEDIO), ultimo: numero(l.ULT_CUSTO) }]));
		for (const pl of planos) {
			let total = 0;
			for (const c of pl.comps) {
				const cc = custos.get(c.subproduto) || { medio: 0, ultimo: 0 };
				total += c.restante * cc.medio; // na unidade base; inclui o que ficou pendente: foi consumido na montagem
				if (c.mov) Object.assign(c.mov, { valor: cc.medio, custoMedio: cc.medio, ultCusto: cc.ultimo });
			}
			if (pl.movP) {
				const unitario = pl.falta > 0 ? n7(total / pl.falta) : 0;
				Object.assign(pl.movP, { valor: unitario, custoMedio: unitario, ultCusto: unitario });
				custo[pl.item] = { unitario, total: Math.round(total * 100) / 100 };
			}
		}
	}

	// Movimentos na ordem da tela (entrada de cada item, depois as saídas dele), pela rotina única de estoque
	const movimentos = [];
	const ref = [];
	for (const pl of planos) {
		if (pl.movP) { movimentos.push(pl.movP); ref.push({ pl, c: null }); }
		for (const c of pl.comps) {
			if (!c.mov) continue;
			c.mov.item = itemDoComponente(usados, pl.item, c.seq);
			movimentos.push(c.mov);
			ref.push({ pl, c });
		}
	}
	const gravados = movimentos.length ? await estoque.movimentarVarios(movimentos, { transaction: t, req: opcoes.req }) : [];
	(gravados || []).forEach((g) => (g && Array.isArray(g.avisos) ? g.avisos : []).forEach((a) => avisos.push(a)));

	// Vínculos de lote/série do lote (lotes_series_comp_lote e lotes_series_lote), pela rotina de lotes
	const componentes = [];
	const acabados = [];
	ref.forEach(({ pl, c }, i) => {
		const m = movimentos[i];
		if (!m.lotes) return;
		if (c) componentes.push({ item: pl.item, seq: c.seq, lotes: lotesDoMov(m.lotes) });
		else acabados.push({ item: pl.item, lotes: (gravados[i] && gravados[i].lotes) || [] });
	});
	if (componentes.length || acabados.length) {
		await estoque.concluirLotesMontagem({ lote: codigo, componentes, acabados }, { transaction: t, req: opcoes.req });
	}

	// Produzido e montado
	for (const pl of planos) {
		if (pl.movP) await exec(t, `UPDATE ${PRI()}.pro_lote SET PRODUZIDO = QTDE WHERE LOTE = :codigo AND ITEM = :item`, { codigo, item: pl.item });
		const pendenteItem = pendencias.some((x) => x.item === pl.item);
		if (!pendenteItem) {
			if (pl.comps.length || pl.movP) await exec(t, `UPDATE ${PRI()}.comp_lote SET QTDE_MONTADA = QUANTIDADE, QTDE_SEPARADA = 0 WHERE LOTE = :codigo AND ITEM = :item`, { codigo, item: pl.item });
			continue;
		}
		for (const c of pl.comps) {
			if (!c.mov) continue;
			await exec(t, `UPDATE ${PRI()}.comp_lote SET QTDE_MONTADA = IFNULL(QTDE_MONTADA, 0) + :qtd, QTDE_SEPARADA = GREATEST(QTDE_SEPARADA - :qtd, 0)
        WHERE LOTE = :codigo AND ITEM = :item AND SEQ = :seq`, { codigo, item: pl.item, seq: c.seq, qtd: c.mov.quantidade });
		}
	}

	return {
		lote: codigo,
		movimentos: movimentos.map((m, i) => ({
			codigo: (gravados[i] && gravados[i].codigo) || null, tipo: m.tipo, ent_sai: m.entSai, item: m.item, item_lote: ref[i].pl.item, seq: ref[i].c ? ref[i].c.seq : null,
			produto: m.produto, quantidade: m.quantidade, unidade: m.unidade, valor: m.valor || 0, lotes: (gravados[i] && gravados[i].lotes) || lotesDoMov(m.lotes),
		})),
		lotes: ref.map(({ pl, c }, i) => (movimentos[i].lotes ? { tipo: c ? 'componente' : 'acabado', item: pl.item, seq: c ? c.seq : null, produto: movimentos[i].produto, lotes: (gravados[i] && gravados[i].lotes) || lotesDoMov(movimentos[i].lotes) } : null)).filter(Boolean),
		avisos,
		pendencias,
		custo,
		itens: planos.map((pl) => ({ item: pl.item, produto: pl.produto, produzido: pl.falta, pendente: pendencias.some((x) => x.item === pl.item) })),
	};
}

/** Monta um item do lote (entrada dele e saída dos componentes dele), sem fechar o lote. */
function montarItem(lote, item, opcoes = {}) {
	return montarItens(lote, [item], opcoes);
}

/**
 * Baixa o que ficou pendente dos componentes dos itens já montados (comp_lote.QTDE_MONTADA < QUANTIDADE com o item
 * produzido). Mesmas opções da montagem; o padrão aqui é permitirPendente = true (baixa o que houver).
 */
function baixarPendentes(lote, opcoes = {}) {
	return montarItens(lote, null, { permitirPendente: true, ...opcoes, somenteComponentes: true });
}

/**
 * Fecha o lote (SITUACAO 'F', data e hora de fechamento). Com conferirPendentes (padrão), item não produzido ou
 * componente pendente impede o fechamento (409 com a lista), salvo aceitarPendentes.
 */
async function fecharLote(lote, { conferirPendentes = true, aceitarPendentes = false, dia, hora } = {}, opcoes = {}) {
	const t = transacao(opcoes);
	const cab = await travarLote(lote, opcoes);
	const codigo = cab.codigo;
	if (cab.situacao !== 'A') throw new ErroMontagem(409, `O lote de montagem ${codigo} já está finalizado.`);
	let pendentes = [];
	if (conferirPendentes) {
		const [itens, comps] = await Promise.all([
			q(t, `SELECT ITEM, PRODUTO, QTDE - PRODUZIDO falta FROM ${PRI()}.pro_lote WHERE LOTE = :codigo AND PRODUZIDO < QTDE`, { codigo }),
			q(t, `SELECT ITEM, SEQ, SUBPRODUTO, QUANTIDADE - IFNULL(QTDE_MONTADA, 0) falta FROM ${PRI()}.comp_lote WHERE LOTE = :codigo AND IFNULL(QTDE_MONTADA, 0) < QUANTIDADE`, { codigo }),
		]);
		pendentes = [
			...itens.map((i) => ({ tipo: 'item', item: numero(i.ITEM), produto: numero(i.PRODUTO), quantidade: n7(i.falta) })),
			...comps.map((c) => ({ tipo: 'componente', item: numero(c.ITEM), seq: numero(c.SEQ), produto: numero(c.SUBPRODUTO), quantidade: n7(c.falta) })),
		];
		if (pendentes.length && !aceitarPendentes) {
			throw new ErroMontagem(409, `O lote de montagem ${codigo} tem ${pendentes.length} pendência(s) de montagem (item não produzido ou componente não baixado): monte ou baixe antes de fechar.`, { pendencias: pendentes });
		}
	}
	const momento = agora();
	await exec(t, `UPDATE ${PRI()}.cad_lote SET SITUACAO = 'F', DATA_FECHAMENTO = :dia, HORA_FECHAMENTO = :hora WHERE CODIGO = :codigo`, { codigo, dia: dia || momento.dia, hora: hora || momento.hora });
	return { codigo, situacao: 'F', pendencias: pendentes };
}

/**
 * Estorno da montagem de um item (ex.: "pronto" marcado por engano): estorna pela rotina única os movimentos P (ITEM =
 * item) e PU (ITEM no bloco item × 1000) do lote, devolve os lotes/séries, diminui o produzido e o montado. Com
 * removerItem, o item sai do lote. Lote finalizado: 409 (salvo permitirFinalizado).
 */
async function estornarItem(lote, item, { removerItem = false, permitirFinalizado = false } = {}, opcoes = {}) {
	const t = transacao(opcoes);
	const cab = await travarLote(lote, opcoes);
	const codigo = cab.codigo;
	item = numero(item);
	if (cab.situacao !== 'A' && !permitirFinalizado) throw new ErroMontagem(409, `O lote de montagem ${codigo} está finalizado: a montagem dos itens não pode ser estornada.`);
	const [p] = await q(t, `SELECT ITEM, PRODUTO, QTDE, PRODUZIDO FROM ${PRI()}.pro_lote WHERE LOTE = :codigo AND ITEM = :item FOR UPDATE`, { codigo, item });
	if (!p) throw new ErroMontagem(404, `O item ${item} não está no lote de montagem ${codigo}.`);
	const de = item * BLOCO + 1;
	const ate = item * BLOCO + BLOCO - 1;
	const movs = await q(t, `SELECT CODIGO, TIPO, ITEM, PRODUTO, QUANTIDADE, FATOR_QTDE FROM ${PRI()}.mvto_produtos
    WHERE CHAVE_MVTO = :codigo AND LOTE_MONTAGEM_ID = :codigo AND ((TIPO = 'P' AND ITEM = :item) OR (TIPO = 'PU' AND ITEM BETWEEN :de AND :ate))
    ORDER BY CODIGO`, { codigo, item, de, ate });
	const comps = await lerComposicao(t, codigo, item);
	const avisos = [];
	if (!movs.length) avisos.push(`O item ${item} do lote ${codigo} não tem movimentos de montagem para estornar.`);

	// Lotes/séries usados (lidos antes do estorno, que apaga mvto_lotes_series)
	const lotes = movs.length ? await q(t, `SELECT ITEM, TIPO, LOTE_SERIE, QUANTIDADE FROM ${PRI()}.mvto_lotes_series
    WHERE CHAVE_MVTO = :codigo AND IFNULL(PRODUCAO_ID, 0) = 0 AND ((TIPO = 'P' AND ITEM = :item) OR (TIPO = 'PU' AND ITEM BETWEEN :de AND :ate))`, { codigo, item, de, ate }) : [];
	const montadoPorSeq = new Map(comps.map((c) => [numero(c.SEQ), numero(c.QTDE_MONTADA)]));
	const seqDe = (m) => {
		const direto = numero(m.ITEM) - item * BLOCO;
		const c = comps.find((x) => numero(x.SEQ) === direto && numero(x.SUBPRODUTO) === numero(m.PRODUTO));
		if (c) return direto;
		const outro = comps.find((x) => numero(x.SUBPRODUTO) === numero(m.PRODUTO) && (montadoPorSeq.get(numero(x.SEQ)) || 0) > 0);
		return outro ? numero(outro.SEQ) : 0;
	};
	let produzido = 0;
	const montado = new Map();
	const componentes = [];
	const acabados = [];
	for (const m of movs) {
		const quantidade = n7(numero(m.QUANTIDADE) / (numero(m.FATOR_QTDE) || 1));
		const dele = lotes.filter((l) => l.TIPO === m.TIPO && numero(l.ITEM) === numero(m.ITEM)).map((l) => ({ lote_serie: numero(l.LOTE_SERIE), quantidade: Math.abs(numero(l.QUANTIDADE)) }));
		if (m.TIPO === 'P') {
			produzido = n7(produzido + quantidade);
			if (dele.length) acabados.push({ item, lotes: dele });
		} else {
			const seq = seqDe(m);
			if (seq) {
				montado.set(seq, n7((montado.get(seq) || 0) + quantidade));
				montadoPorSeq.set(seq, n7((montadoPorSeq.get(seq) || 0) - quantidade));
				if (dele.length) componentes.push({ item, seq, lotes: dele });
			}
		}
	}
	if (componentes.length || acabados.length) await estoque.estornarLotesMontagem({ lote: codigo, componentes, acabados }, { transaction: t, req: opcoes.req });
	const estornados = movs.length ? await estoque.estornarVarios(movs.map((m) => numero(m.CODIGO)), { transaction: t, req: opcoes.req, observacao: `estorno da montagem do item ${item} do lote ${codigo}` }) : [];
	if (produzido > 0) await exec(t, `UPDATE ${PRI()}.pro_lote SET PRODUZIDO = GREATEST(PRODUZIDO - :qtd, 0) WHERE LOTE = :codigo AND ITEM = :item`, { codigo, item, qtd: produzido });
	for (const [seq, quantidade] of montado) {
		await exec(t, `UPDATE ${PRI()}.comp_lote SET QTDE_MONTADA = GREATEST(IFNULL(QTDE_MONTADA, 0) - :qtd, 0) WHERE LOTE = :codigo AND ITEM = :item AND SEQ = :seq`, { codigo, item, seq, qtd: quantidade });
	}
	if (removerItem) {
		await estoque.apagarLotesMontagem({ lote: codigo, item }, { transaction: t });
		await exec(t, `DELETE FROM ${PRI()}.comp_lote WHERE LOTE = :codigo AND ITEM = :item`, { codigo, item });
		await exec(t, `DELETE FROM ${PRI()}.pro_lote WHERE LOTE = :codigo AND ITEM = :item`, { codigo, item });
	}
	return {
		lote: codigo, item, removido: !!removerItem, produzido_estornado: produzido, avisos,
		componentes: [...montado].map(([seq, quantidade]) => ({ seq, quantidade })),
		movimentos: movs.map((m, i) => ({ codigo: numero(m.CODIGO), tipo: m.TIPO, item: numero(m.ITEM), produto: numero(m.PRODUTO), quantidade: n7(numero(m.QUANTIDADE) / (numero(m.FATOR_QTDE) || 1)), regra: estornados[i] ? estornados[i].regra : null })),
	};
}

module.exports = {
	abrirLote, incluirItem, montarItem, montarItens, baixarPendentes, fecharLote, estornarItem, travarLote,
	composicaoDoPedido, engenharia, registrarOrigem, descricaoOrigem, temColunaAutomatico, marcaAutomatico, ErroMontagem, BLOCO,
	_teste: { itemDoComponente, limparCache: () => { const c = cacheColuna(); delete c.valor; delete c.quando; } },
};
