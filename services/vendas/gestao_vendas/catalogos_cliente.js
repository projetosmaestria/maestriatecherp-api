const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const { hoje } = require('./cadastro_simples');

/*
 * Catálogos enviados de um cliente (TFRM_ConsultaCatalogosCliente do desktop, aberto pelo menu da consulta de
 * clientes): os catálogos que o cliente recebeu ou vai receber, pelos lotes (catalogos_lista_clientes com LIG_ID_LOTE
 * do lote) e os individuais (LIG_ID_LOTE = 0, com o catálogo em LIG_ID_CATALOGO_INDIV e quem incluiu em ID_USUARIO_INDIV).
 * A linha de um lote que não existe mais (LIG_ID_LOTE nulo depois do script_catalogos_clientes.sql, ou um código sem
 * lote) aparece como "lote excluído".
 *
 * Diferenças do desktop:
 * - o envio individual pode ser marcado como enviado sem imprimir a etiqueta (ex.: catálogo entregue em mãos) e, se
 *   ainda não foi enviado, removido;
 * - a etiqueta é um PDF (como nos lotes) e só marca o envio quando o usuário pede, depois de o PDF ser gerado;
 * - um catálogo que já está na lista do cliente (pendente) não é incluído de novo; um já enviado pode ser reenviado.
 */

const DATA = (col) => `IF(${col} IS NULL OR ${col} = '0000-00-00', '', DATE_FORMAT(${col}, '%Y-%m-%d'))`;
const ENVIADO = (col) => `(${col} IS NOT NULL AND ${col} > '1900-01-01')`;

/** Linhas da lista do cliente (todas ou só as `linhas` pedidas). */
async function linhas(cliente, tr = null, { ids = null, travar = false } = {}) {
	const filtroIds = ids ? 'AND lc.ID IN (:ids)' : '';
	const l = await b.consultar(`SELECT lc.ID linha, lc.LIG_ID_LOTE lote, (l.ID_LOTE IS NOT NULL) lote_existe,
		IF(lc.LIG_ID_LOTE = 0, lc.LIG_ID_CATALOGO_INDIV, l.LIG_ID_CATALOGO) catalogo, TRIM(cat.DESCRICAO) catalogo_nome,
		lc.ID_CONTATO contato, TRIM(cc.NOME) contato_nome, ${DATA('lc.DATA_ENVIO')} envio, ${DATA('l.DATA_ENVIO')} envio_lote,
		${DATA('l.DATA_CADASTRO')} cadastro_lote, IF(lc.LIG_ID_LOTE = 0, lc.ID_USUARIO_INDIV, l.ID_USUARIO) usuario, TRIM(v.NOME) usuario_nome
		FROM ${b.PRI()}.catalogos_lista_clientes lc
		LEFT JOIN ${b.PRI()}.catalogos_lote l ON l.ID_LOTE = lc.LIG_ID_LOTE
		LEFT JOIN ${b.PRI()}.catalogos cat ON cat.ID = IF(lc.LIG_ID_LOTE = 0, lc.LIG_ID_CATALOGO_INDIV, l.LIG_ID_CATALOGO)
		LEFT JOIN ${b.PUB()}.cli_cont cc ON cc.CODIGO = lc.ID_CONTATO
		LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = IF(lc.LIG_ID_LOTE = 0, lc.ID_USUARIO_INDIV, l.ID_USUARIO)
		WHERE lc.LIG_ID_CLIENTE = :cliente ${filtroIds}
		ORDER BY (lc.LIG_ID_LOTE = 0) DESC, lc.ID DESC LIMIT 1000${travar ? ' FOR UPDATE' : ''}`, { cliente, ids: ids || [0] }, tr);
	return l.map((x) => {
		const lote = x.lote === null ? null : Number(x.lote);
		const tipo = lote === 0 ? 'individual' : (lote && Number(x.lote_existe) ? 'lote' : 'lote_excluido');
		const envio = x.envio || '';
		return {
			linha: Number(x.linha), tipo, lote: lote || null, catalogo: Number(x.catalogo) || 0, catalogo_nome: x.catalogo_nome || '',
			contato: Number(x.contato) || 0, contato_nome: x.contato_nome || '', cadastro_lote: x.cadastro_lote || '',
			envio, envio_lote: x.envio_lote || '', enviado: Boolean(envio || x.envio_lote),
			usuario: Number(x.usuario) || 0, usuario_nome: x.usuario_nome || '',
		};
	});
}

/** Catálogos ativos (para incluir um envio individual). */
async function catalogosAtivos() {
	const l = await b.consultar(`SELECT ID id, TRIM(DESCRICAO) descricao FROM ${b.PRI()}.catalogos WHERE ATIVO = 'S' ORDER BY DESCRICAO LIMIT 500`);
	return l.map((x) => ({ id: Number(x.id), descricao: x.descricao || '' }));
}

/** Trava o cliente (evita duas inclusões iguais ao mesmo tempo) e confere que ele existe. */
async function travarCliente(cliente, tr) {
	const [c] = await b.consultar(`SELECT CODIGO FROM ${b.PUB()}.cad_clie WHERE CODIGO = :cliente FOR UPDATE`, { cliente }, tr);
	if (!c) throw new ErroBaixa(404, 'Cliente não encontrado.');
}

/** Inclui um envio individual do catálogo para o cliente (479.07). */
async function adicionar(cliente, catalogo, ctx) {
	const codigo = Number(catalogo) || 0;
	if (!codigo) throw new ErroBaixa(422, 'Escolha o catálogo.');
	return b.emTransacao(ctx.tr || null, async (tr) => {
		await travarCliente(cliente, tr);
		const [cat] = await b.consultar(`SELECT ID, TRIM(DESCRICAO) descricao, ATIVO FROM ${b.PRI()}.catalogos WHERE ID = :c`, { c: codigo }, tr);
		if (!cat) throw new ErroBaixa(422, `Catálogo ${codigo} não encontrado.`);
		if (cat.ATIVO === 'N') throw new ErroBaixa(422, `O catálogo ${codigo} - ${cat.descricao} está inativo.`);
		const pendente = (await linhas(cliente, tr)).find((l) => l.catalogo === codigo && !l.enviado);
		if (pendente) {
			const onde = pendente.tipo === 'individual' ? 'como envio individual' : `no lote ${pendente.lote || '(excluído)'}`;
			throw new ErroBaixa(422, `O catálogo ${codigo} - ${cat.descricao} já está na lista do cliente ${onde}, ainda não enviado.`);
		}
		const linha = await b.inserir(`INSERT INTO ${b.PRI()}.catalogos_lista_clientes (LIG_ID_LOTE, LIG_ID_CLIENTE, LIG_ID_CATALOGO_INDIV, ID_USUARIO_INDIV)
			VALUES (0, :cliente, :catalogo, :usuario)`, { cliente, catalogo: codigo, usuario: ctx.usuario }, tr);
		return { linha: Number(linha), catalogo: codigo, catalogo_nome: cat.descricao };
	});
}

/**
 * Marca como enviadas as linhas escolhidas do cliente, como o desktop ao imprimir a etiqueta: o envio individual
 * recebe a data e quem enviou; no lote, todos os contatos do cliente naquele lote. O cliente recebe a data do último
 * envio de catálogo. Linhas já enviadas ficam como estão.
 */
async function marcarEnviado(cliente, ids, ctx) {
	const pedidos = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter((n) => n > 0))];
	if (!pedidos.length) throw new ErroBaixa(422, 'Selecione os catálogos que foram enviados.');
	return b.emTransacao(ctx.tr || null, async (tr) => {
		await travarCliente(cliente, tr);
		const achadas = await linhas(cliente, tr, { ids: pedidos });
		if (achadas.length !== pedidos.length) throw new ErroBaixa(422, 'Algum catálogo selecionado não é deste cliente. Atualize a lista.');
		const marcar = achadas.filter((l) => !l.enviado);
		if (!marcar.length) return { marcadas: [], data: '' };
		const data = hoje();
		for (const l of marcar) {
			if (l.tipo === 'individual') {
				await b.executar(`UPDATE ${b.PRI()}.catalogos_lista_clientes SET ENVIOU = 'S', DATA_ENVIO = :data, ID_USUARIO_INDIV = :usuario WHERE ID = :linha`, { data, usuario: ctx.usuario, linha: l.linha }, tr);
			} else if (l.tipo === 'lote') {
				await b.executar(`UPDATE ${b.PRI()}.catalogos_lista_clientes SET ENVIOU = 'S', DATA_ENVIO = :data WHERE LIG_ID_LOTE = :lote AND LIG_ID_CLIENTE = :cliente`, { data, lote: l.lote, cliente }, tr);
			} else {
				await b.executar(`UPDATE ${b.PRI()}.catalogos_lista_clientes SET ENVIOU = 'S', DATA_ENVIO = :data WHERE ID = :linha`, { data, linha: l.linha }, tr);
			}
		}
		await b.executar(`UPDATE ${b.PUB()}.cad_clie SET DATA_ULT_ENVIO_CATALOGO = :data WHERE CODIGO = :cliente`, { data, cliente }, tr);
		return { marcadas: marcar, data };
	});
}

/** Remove um envio individual ainda não enviado (479.07). */
async function remover(cliente, linha, ctx) {
	return b.emTransacao(ctx.tr || null, async (tr) => {
		await travarCliente(cliente, tr);
		const [l] = await linhas(cliente, tr, { ids: [Number(linha) || 0] });
		if (!l) throw new ErroBaixa(404, 'Catálogo não encontrado na lista do cliente.');
		if (l.tipo !== 'individual') throw new ErroBaixa(409, 'Este catálogo veio de um lote: retire o cliente do lote em Gestão de Vendas &gt; Catálogos - Lotes.');
		if (l.enviado) throw new ErroBaixa(409, `Este catálogo já foi enviado em ${l.envio.split('-').reverse().join('/')} e não pode ser removido.`);
		await b.executar(`DELETE FROM ${b.PRI()}.catalogos_lista_clientes WHERE ID = :linha AND LIG_ID_LOTE = 0`, { linha: l.linha }, tr);
		return l;
	});
}

module.exports = { linhas, catalogosAtivos, adicionar, marcarEnviado, remover };
