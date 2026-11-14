const { QueryTypes } = require('sequelize');
const db = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const config = require('./config');

/*
 * Avaliação de fornecedores, etapa 3: homologação e documentos (decisão 9 de 13/11/2026).
 *   - principal.fornecedor_homologacao: situação (E em homologação, H homologado, R reprovado), criticidade, observação.
 *   - principal.fornecedor_documento: documento entregue (tipo da parametrização), validade e o arquivo.
 *   - O arquivo fica nos anexos do fornecedor do SAX desktop (principal.anexos_fornecedor, gravado no banco,
 *     TIPO_ARMAZENAMENTO = 'BANCO'), para aparecer também no cadastro do desktop; fornecedor_documento.CAMINHO_ARQUIVO
 *     guarda "anexos_fornecedor:<ID_ANEXO>".
 * Documentos exigidos de um fornecedor = os ligados às categorias de compra que ele fornece (grupos dos produtos e
 * serviços dos orçamentos/pedidos dele nos últimos 24 meses, pelo mapa da parametrização), ou de uma lista de
 * categorias informada (ex.: as do orçamento que vai virar pedido).
 */

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const PUB = () => `${bancoEmpresa.prefixo()}_publico`;
const consultar = (sql, replacements = {}, transaction = null) => db.query(sql, { type: QueryTypes.SELECT, replacements, transaction });

const SITUACOES = { E: 'Em homologação', H: 'Homologado', R: 'Reprovado' };
const CRITICIDADES = { ESTRATEGICO: 'Estratégico', ALAVANCAGEM: 'Alavancagem', GARGALO: 'Gargalo', ROTINA: 'Rotina' };
const TIPOS_ARQUIVO = { 'application/pdf': '.PDF', 'image/jpeg': '.JPEG', 'image/png': '.PNG' };
const TAMANHO_MAXIMO = 5 * 1024 * 1024;
const PREFIXO_ANEXO = 'anexos_fornecedor:';

const hojeIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const diasEntre = (a, b) => Math.round((new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / 86400000);

/** Situação da validade: sem_validade | em_dia | vence (dentro dos dias de aviso) | vencido. */
function situacaoValidade(validade, diasAviso, hoje = hojeIso()) {
	const v = String(validade || '').slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || v <= '1900-01-01') return { situacao: 'sem_validade', dias: null };
	const dias = diasEntre(hoje, v);
	if (dias < 0) return { situacao: 'vencido', dias };
	if (dias <= Math.max(0, Number(diasAviso) || 0)) return { situacao: 'vence', dias };
	return { situacao: 'em_dia', dias };
}

/**
 * Pendências dos documentos: exigidos (ids) × entregues ({ documento_id, validade }) com a parametrização.
 * Documento entregue mais de uma vez vale o de maior validade. Devolve [{ documento_id, nome, motivo }].
 */
function pendencias(exigidos, entregues, documentos, hoje = hojeIso()) {
	const lista = [];
	for (const id of exigidos) {
		const doc = documentos.find((d) => Number(d.id) === Number(id));
		if (!doc || doc.ativo === 'N') continue;
		const deste = entregues.filter((e) => Number(e.documento_id) === Number(id));
		if (!deste.length) { lista.push({ documento_id: Number(id), nome: doc.nome, motivo: 'não entregue' }); continue; }
		if (doc.exige_validade !== 'S') continue;
		const melhor = deste.map((e) => String(e.validade || '').slice(0, 10)).sort().pop();
		const v = situacaoValidade(melhor, 0, hoje);
		if (v.situacao === 'sem_validade') lista.push({ documento_id: Number(id), nome: doc.nome, motivo: 'sem validade informada' });
		else if (v.situacao === 'vencido') lista.push({ documento_id: Number(id), nome: doc.nome, motivo: `vencido desde ${melhor.split('-').reverse().join('/')}` });
	}
	return lista;
}

/** Categorias de compra que o fornecedor fornece (orçamentos e pedidos dos últimos 24 meses). */
async function categoriasDoFornecedor(fornecedor, param, transaction = null) {
	const mapa = config.mapaCategorias(param);
	const [prod, serv] = await Promise.all([
		consultar(`SELECT DISTINCT cp.GRUPO grupo FROM ${PRI()}.cad_comp c JOIN ${PRI()}.pro_comp po ON po.ORDEM = c.CODIGO
			LEFT JOIN ${PUB()}.cad_prod cp ON cp.CODIGO = po.PRODUTO
			WHERE c.FORNECEDOR = :fornecedor AND c.DATA_CADASTRO >= DATE_SUB(CURDATE(), INTERVAL 24 MONTH)`, { fornecedor }, transaction).catch(() => []),
		consultar(`SELECT DISTINCT cs.GRUPO grupo FROM ${PRI()}.cad_comp c JOIN ${PRI()}.ser_comp so ON so.ORDEM = c.CODIGO
			LEFT JOIN ${PUB()}.cad_serv cs ON cs.CODIGO = so.SERVICO
			WHERE c.FORNECEDOR = :fornecedor AND c.DATA_CADASTRO >= DATE_SUB(CURDATE(), INTERVAL 24 MONTH)`, { fornecedor }, transaction).catch(() => []),
	]);
	const ids = new Set([...prod.map((p) => mapa.categoriaDe('P', p.grupo)), ...serv.map((s) => mapa.categoriaDe('S', s.grupo))].filter((x) => x > 0));
	return [...ids];
}

/** Documentos exigidos para as categorias (ids dos documentos ativos ligados a elas). */
function exigidosPara(categorias, param) {
	const ids = new Set();
	for (const c of param.categorias.filter((x) => categorias.includes(Number(x.id)))) c.documentos.forEach((d) => ids.add(Number(d)));
	return [...ids].filter((id) => param.documentos.some((d) => Number(d.id) === id && d.ativo !== 'N'));
}

/** Documentos entregues pelo fornecedor (sem o conteúdo do arquivo). */
async function entregues(fornecedor, transaction = null) {
	return consultar(`SELECT d.ID id, d.DOCUMENTO_ID documento_id, DATE_FORMAT(d.VALIDADE, '%Y-%m-%d') validade, d.NOME_ARQUIVO nome_arquivo,
			d.CAMINHO_ARQUIVO caminho, d.OBSERVACAO observacao, d.USUARIO usuario, TRIM(COALESCE(v.NOME, '')) usuario_nome,
			DATE_FORMAT(d.DATA_CADASTRO, '%Y-%m-%d %H:%i') data_cadastro
		FROM ${PRI()}.fornecedor_documento d LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = d.USUARIO
		WHERE d.FORNECEDOR = :fornecedor ORDER BY d.DOCUMENTO_ID, d.VALIDADE DESC, d.ID DESC`, { fornecedor }, transaction);
}

/** Homologação completa do fornecedor: situação, categorias, documentos exigidos/entregues e pendências. */
async function doFornecedor(fornecedor, { transaction = null, categorias = null } = {}) {
	const param = await config.parametrizacao(transaction);
	const [h] = await consultar(`SELECT h.SITUACAO situacao, h.CRITICIDADE criticidade, h.OBSERVACAO observacao,
			DATE_FORMAT(h.DATA_SITUACAO, '%Y-%m-%d %H:%i') data_situacao, h.USUARIO_SITUACAO usuario, TRIM(COALESCE(v.NOME, '')) usuario_nome
		FROM ${PRI()}.fornecedor_homologacao h LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = h.USUARIO_SITUACAO
		WHERE h.FORNECEDOR = :fornecedor`, { fornecedor }, transaction).catch(() => []);
	const cats = categorias || await categoriasDoFornecedor(fornecedor, param, transaction);
	const exigidos = exigidosPara(cats, param);
	const lista = await entregues(fornecedor, transaction);
	const hoje = hojeIso();
	const docs = lista.map((e) => {
		const doc = param.documentos.find((d) => Number(d.id) === Number(e.documento_id)) || {};
		const v = doc.exige_validade === 'S' ? situacaoValidade(e.validade, doc.dias_aviso, hoje) : { situacao: 'sem_validade', dias: null };
		return {
			id: Number(e.id), documento_id: Number(e.documento_id), documento: doc.nome || `Documento ${e.documento_id}`,
			validade: e.validade && e.validade > '1900-01-01' ? e.validade : null, validade_situacao: v.situacao, dias_para_vencer: v.dias,
			nome_arquivo: e.nome_arquivo || '', tem_arquivo: String(e.caminho || '').startsWith(PREFIXO_ANEXO), observacao: e.observacao || '',
			usuario_nome: e.usuario_nome || '', data_cadastro: e.data_cadastro,
		};
	});
	return {
		situacao: h ? h.situacao : '', situacao_rotulo: h ? SITUACOES[h.situacao] || '' : 'Sem homologação',
		criticidade: h ? h.criticidade || '' : '', observacao: h ? h.observacao || '' : '',
		data_situacao: h ? h.data_situacao : null, usuario_nome: h ? h.usuario_nome : '',
		categorias: param.categorias.filter((c) => cats.includes(Number(c.id))).map((c) => ({ id: c.id, nome: c.nome, permite_sem_homologacao: c.permite_sem_homologacao !== 'N' })),
		documentos_tipos: param.documentos.filter((d) => d.ativo !== 'N').map((d) => ({
			id: d.id, nome: d.nome, exige_validade: d.exige_validade === 'S', dias_aviso: d.dias_aviso,
			exigido: exigidos.includes(Number(d.id)),
			categorias: param.categorias.filter((c) => c.documentos.includes(Number(d.id))).map((c) => c.nome),
		})),
		documentos: docs,
		pendencias: pendencias(exigidos, lista, param.documentos, hoje),
	};
}

/**
 * Aviso no sino dos documentos que vencem (dentro dos dias de aviso do tipo) ou venceram: um aviso por documento e
 * situação para cada usuário com a permissão 1029.01, só a validade mais recente de cada tipo por fornecedor e só com a
 * avaliação ligada. Roda todo dia (cron.js). Devolve quantos avisos foram criados.
 */
async function avisarVencimentos(hoje = hojeIso()) {
	const par = await config.parametros();
	if (!par.ativa) return 0;
	const notificacao = require('../../../utils/notificacao');
	const xlog = require('../../../databases/sq_xlog');
	const docs = await consultar(`SELECT d.ID id, d.FORNECEDOR fornecedor, DATE_FORMAT(d.VALIDADE, '%Y-%m-%d') validade, a.NOME documento, a.DIAS_AVISO dias_aviso,
			TRIM(COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL)) fornecedor_nome
		FROM ${PRI()}.fornecedor_documento d
		JOIN ${PRI()}.fornecedor_avaliacao_documento a ON a.ID = d.DOCUMENTO_ID AND a.ATIVO <> 'N' AND a.EXIGE_VALIDADE = 'S'
		JOIN ${PUB()}.cad_forn f ON f.CODIGO = d.FORNECEDOR AND IFNULL(f.ATIVO, 'S') <> 'N'
		WHERE d.VALIDADE > '1900-01-01' AND d.VALIDADE <= DATE_ADD(:hoje, INTERVAL a.DIAS_AVISO DAY)
		  AND NOT EXISTS (SELECT 1 FROM ${PRI()}.fornecedor_documento n WHERE n.FORNECEDOR = d.FORNECEDOR AND n.DOCUMENTO_ID = d.DOCUMENTO_ID AND n.VALIDADE > d.VALIDADE)`, { hoje });
	if (!docs.length) return 0;
	const usuarios = (await consultar(`SELECT DISTINCT p.VENDEDOR usuario FROM ${PRI()}.permissoes p JOIN ${PUB()}.cad_vend v ON v.CODIGO = p.VENDEDOR
		WHERE p.OPCOES = '1029.01' AND v.ATIVO = 'S' AND IFNULL(v.BLOQUEADO, 'N') <> 'S'`).catch(() => [])).map((u) => Number(u.usuario)).filter((u) => u > 0);
	let criados = 0;
	for (const d of docs) {
		const v = situacaoValidade(d.validade, d.dias_aviso, hoje);
		if (!['vence', 'vencido'].includes(v.situacao)) continue;
		const tipo = v.situacao === 'vencido' ? 'DOC_FORNECEDOR_VENCIDO' : 'DOC_FORNECEDOR_VENCE';
		const data = d.validade.split('-').reverse().join('/');
		for (const u of usuarios) {
			const [ja] = await xlog.query(`SELECT 1 x FROM avisoslog WHERE USUARIO_ID = :u AND TIPO = :tipo AND REGISTRO_TABELA = 'fornecedor_documento' AND REGISTRO_ID = :id LIMIT 1`,
				{ type: QueryTypes.SELECT, replacements: { u, tipo, id: String(d.id) } }).catch(() => [null]);
			if (ja) continue;
			await notificacao.criar(u, {
				tipo,
				titulo: v.situacao === 'vencido' ? `Documento vencido: ${d.fornecedor_nome}` : `Documento vence em ${v.dias} dia(s): ${d.fornecedor_nome}`,
				mensagem: `${d.documento} do fornecedor ${d.fornecedor_nome} ${v.situacao === 'vencido' ? 'venceu em' : 'vence em'} ${data}. Peça a renovação e anexe o novo documento na homologação do fornecedor.`,
				link: `purchase/supplier_rating?homologacao=${d.fornecedor}`, registroTabela: 'fornecedor_documento', registroId: d.id,
			}).then(() => { criados += 1; }).catch((e) => console.error('[avaliacao_fornecedor] aviso de documento:', e.message));
		}
	}
	return criados;
}

module.exports = {
	SITUACOES, CRITICIDADES, TIPOS_ARQUIVO, TAMANHO_MAXIMO, PREFIXO_ANEXO,
	situacaoValidade, pendencias, categoriasDoFornecedor, exigidosPara, entregues, doFornecedor, hojeIso, avisarVencimentos,
};
