const { QueryTypes } = require('sequelize');
const dbProducao = require('../../../databases/sq_producao');
const bancoEmpresa = require('../../../utils/banco_empresa');
const visibilidade = require('../../../utils/visibilidade_producao');
const venda = require('./venda');
const livroFiscal = require('./livro_fiscal');

/*
 * Modelos de documentos: dados da ordem de produção (PPCP > Ordens de produção > Imprimir com modelo). Equivale ao
 * "Imprimir" com configuração de impressão do SAX desktop (u_consultaOrdemProducao.pas, ImprimirProducaoConf; modelos
 * config_impressao TIPO_DOC 'PR'), com as diferenças:
 *   - máquinas e operadores vêm dos recursos das operações da própria ordem (as tabelas maq_rec e operad_rec que o
 *     desktop consulta não existem mais na estrutura atual);
 *   - os apontamentos vêm de apontamento_detalhe (o desktop lê cad_apon, que não é mais gravada);
 *   - características e imagens entram quando existem na base (carac_prod e fotos_producao).
 * Visibilidade da tela: empresas liberadas e, sem a 400.12, só as ordens do próprio usuário (404 fora disso).
 */

const TIPO = 'ordem_producao';
const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const PRO = () => bancoEmpresa.banco('producao');
const consultar = (sql, replacements = {}) => dbProducao.query(sql, { type: QueryTypes.SELECT, replacements });
const n = (v) => Number(v) || 0;
const t = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).replace(/\0/g, '').trim();
const arred = (v) => Math.round((n(v) + Number.EPSILON) * 100) / 100;
const SITUACOES = { A: 'Não iniciada', N: 'Em andamento', P: 'Pausada', E: 'Encerrada' };
const SITUACOES_OPERACAO = { FINALIZADO: 'Finalizada', 'EM ANDAMENTO': 'Em andamento', PAUSADA: 'Pausada', 'NAO INICIADA': 'Não iniciada' };

/** "AAAA-MM-DD hh:mm" → { data, hora, completo: "dd/mm/aaaa hh:mm" }. */
function partes(valor) {
	const m = t(valor).match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2}))?/);
	if (!m || m[1] <= '1900') return { data: '', hora: '', completo: '' };
	const hora = m[4] || '';
	return { data: `${m[1]}-${m[2]}-${m[3]}`, hora, completo: `${m[3]}/${m[2]}/${m[1]}${hora ? ` ${hora}` : ''}` };
}

function duracao(segundos) {
	const s = Math.max(0, Math.round(n(segundos)));
	const dois = (v) => String(v).padStart(2, '0');
	return `${dois(Math.floor(s / 3600))}:${dois(Math.floor((s % 3600) / 60))}`;
}

/** Lista que não pode impedir a impressão (tabela ou coluna que a base ainda não tem). */
const seguro = (nome, promessa) => promessa.catch((e) => {
	console.error(`Modelos de documentos: ${nome} da ordem de produção não carregado(s):`, e.message);
	return [];
});

const lerProduto = (op) => consultar(`SELECT pr.CODIGO codigo, TRIM(pr.DESCRICAO) descricao, TRIM(pr.DESCR_REDUZ) descricao_reduzida, TRIM(pr.NUM_FABRICANTE) codigo_barras,
	TRIM(pr.NUM_ORIGINAL) referencia, pr.APLICACAO aplicacao, TRIM(pr.MSG_PRODUTO) mensagem, pr.CUSTO_MEDIO custo_medio, pr.ULT_CUSTO ultimo_custo, pr.GARANTIA garantia_meses,
	(SELECT TRIM(m.DESCRICAO) FROM ${PUB()}.cad_pmar m WHERE m.CODIGO = pr.MARCA) marca,
	(SELECT TRIM(g.NOME) FROM ${PUB()}.cad_pgru g WHERE g.CODIGO = pr.GRUPO) grupo,
	pr.CLASS_FISCAL classificacao_codigo, (SELECT TRIM(c.NCM) FROM ${PUB()}.class_fiscal c WHERE c.CODIGO = pr.CLASS_FISCAL) ncm,
	(SELECT TRIM(s.LOCAL_PRODUTO) FROM ${PRI()}.prod_setor s WHERE s.PRODUTO = pr.CODIGO AND TRIM(s.LOCAL_PRODUTO) <> '' ORDER BY s.SETOR = :setor DESC, s.SETOR LIMIT 1) local
	FROM ${PUB()}.cad_prod pr WHERE pr.CODIGO = :produto`, { produto: n(op.produto), setor: n(op.setor_acabado) });

const lerComponentes = (id) => consultar(`SELECT ae.ITEM item, ae.PRODUTO codigo, TRIM(pr.DESCRICAO) descricao, TRIM(pr.DESCR_REDUZ) descricao_reduzida,
	TRIM(pr.NUM_FABRICANTE) codigo_barras, TRIM(pr.NUM_ORIGINAL) referencia, TRIM(pr.MSG_PRODUTO) mensagem, pr.ULT_CUSTO ultimo_custo, ae.CUSTO custo,
	(SELECT TRIM(c.NCM) FROM ${PUB()}.class_fiscal c WHERE c.CODIGO = pr.CLASS_FISCAL) ncm, pr.CLASS_FISCAL classificacao_codigo,
	(SELECT TRIM(u.SIGLA) FROM ${PUB()}.unid_prod u WHERE u.PRODUTO = ae.PRODUTO AND u.PADR_SAI = 'S' ORDER BY u.ITEM LIMIT 1) unidade,
	(SELECT TRIM(s.NOME) FROM ${PRI()}.setores s WHERE s.CODIGO = ae.SETOR) setor,
	(SELECT TRIM(l.LOCAL_PRODUTO) FROM ${PRI()}.prod_setor l WHERE l.PRODUTO = ae.PRODUTO AND l.SETOR = ae.SETOR LIMIT 1) local,
	ae.QUANTIDADE quantidade, ae.UTILIZADO utilizado, ae.PERDIDO perdido, ae.DEVOLVIDO devolvido, ae.SUBST substituido, NULLIF(ae.PROD_SUBST, 0) substituto_codigo,
	(SELECT TRIM(x.DESCRICAO) FROM ${PUB()}.cad_prod x WHERE x.CODIGO = ae.PROD_SUBST AND ae.PROD_SUBST > 0) substituto_descricao,
	NULLIF(NULLIF(TRIM(ae.LOTE_PRODUTO), '0'), '') lote
	FROM ajuste_empenho ae LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = ae.PRODUTO WHERE ae.PRODUCAO = :id ORDER BY ae.ITEM, ae.PRODUTO`, { id });

const lerApontamentos = (id) => consultar(`SELECT d.ID_APONTAMENTO codigo, a.PRIORIDADE sequencia,
	COALESCE(NULLIF(CONVERT(TRIM(o.DESCRICAO) USING utf8mb4), ''), CONCAT('Operação ', a.PRIORIDADE)) operacao, TIME_FORMAT(a.TEMPO_PREV, '%H:%i') tempo_previsto,
	IF(d.DATA_INICIO > '1900-01-01', DATE_FORMAT(d.DATA_INICIO, '%Y-%m-%d'), '') data_inicio, TIME_FORMAT(d.HORA_INICIO, '%H:%i') hora_inicio,
	IF(d.DATA_FIM > '1900-01-01', DATE_FORMAT(d.DATA_FIM, '%Y-%m-%d'), '') data_termino, IF(d.DATA_FIM > '1900-01-01', TIME_FORMAT(d.HORA_FIM, '%H:%i'), '') hora_termino,
	IF(d.DATA_INICIO > '1900-01-01' AND d.DATA_FIM > '1900-01-01', TIMESTAMPDIFF(SECOND, CONCAT(d.DATA_INICIO, ' ', COALESCE(d.HORA_INICIO, '00:00:00')), CONCAT(d.DATA_FIM, ' ', COALESCE(d.HORA_FIM, '00:00:00'))), NULL) segundos,
	d.PRODUZIDO produzido, d.PERDIDO perdido
	FROM apontamento_detalhe d JOIN apontamento a ON a.COD_BARRAS = d.LIG_ID_OPERACAO
	LEFT JOIN operacao_producao o ON o.COD_BARRAS = a.COD_BARRAS AND o.PRODUCAO = a.PRODUCAO
	WHERE a.PRODUCAO = :id ORDER BY d.DATA_INICIO, d.HORA_INICIO, d.ID_APONTAMENTO`, { id });

// Recursos das operações da ordem: TIPO 'M' = máquina, 'O' = operador (COD_TIPO aponta para o cadastro)
const lerRecursos = (id) => consultar(`SELECT o.SEQUENCIA item, r.CODIGO codigo, TRIM(r.NOME) nome, r.TIPO tipo, r.COD_TIPO cadastro, TIME_FORMAT(a.TEMPO_PREV, '%H:%i') tempo_previsto,
	IF(r.TIPO = 'M', (SELECT TRIM(m.DESCRICAO) FROM maquinas m WHERE m.CODIGO = r.COD_TIPO), (SELECT TRIM(p.DESCRICAO) FROM operadores p WHERE p.CODIGO = r.COD_TIPO)) cadastro_nome
	FROM operacao_producao o JOIN recursos r ON r.CODIGO = o.COD_RECURSO LEFT JOIN apontamento a ON a.COD_BARRAS = o.COD_BARRAS AND a.PRODUCAO = o.PRODUCAO
	WHERE o.PRODUCAO = :id ORDER BY o.SEQUENCIA, r.CODIGO`, { id });

async function lerCaracteristicas(id) {
	// VALOR_TEXTO (características do tipo texto) só existe nas bases com o script das características da ordem
	const comTexto = await require('../../ppcp/roteiro').temColuna(`${PRO()}.carac_prod`, 'VALOR_TEXTO');
	return consultar(`SELECT cp.ITEM item, c.CODIGO codigo, TRIM(c.DESCRICAO) descricao, TRIM(c.UNIDADE) unidade, COALESCE(c.TIPO, 'NUMERO') tipo, cp.VALOR valor,
		${comTexto ? 'TRIM(cp.VALOR_TEXTO)' : 'NULL'} valor_texto
		FROM ${PRO()}.carac_prod cp JOIN ${PUB()}.caracteristicas c ON c.CODIGO = cp.CARAC WHERE cp.PRODUCAO = :id ORDER BY cp.ITEM, cp.CARAC`, { id });
}

/** Imagens da ordem sem o conteúdo (os PDF anexados não entram num documento impresso). */
const lerImagens = (id) => consultar(`SELECT CODIGO codigo, SEQ sequencia, TRIM(DESCRICAO) descricao FROM ${PUB()}.fotos_producao
	WHERE PRODUCAO = :id AND UPPER(TRIM(EXT)) <> 'PDF' ORDER BY SEQ, CODIGO`, { id });

const lerUsuario = (codigo) => consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(APELIDO) apelido, TRIM(EMAIL) email, TRIM(ENDERECO) endereco, TRIM(BAIRRO) bairro,
	TRIM(CIDADE) cidade, TRIM(ESTADO) uf, TRIM(CEP) cep, TRIM(TELEFONE) telefone, TRIM(CELULAR) celular FROM ${PUB()}.cad_vend WHERE CODIGO = :codigo`, { codigo: n(codigo) });

/** Valor da característica: número sem zeros à direita ou o texto. */
function valorCaracteristica(c) {
	if (c.tipo === 'TEXTO') return t(c.valor_texto);
	return n(c.valor).toLocaleString('pt-BR', { maximumFractionDigits: 7 });
}

/** Junta o que foi lido no formato do catálogo (sem banco). */
function montarDados({ op, empresa = {}, usuario = {}, produto = {}, componentes = [], operacoes = [], apontamentos = [], pedidos = [], caracteristicas = [], imagens = [], recursos = [] }) {
	const quantidade = n(op.quantidade);
	const inicio = partes(op.inicio);
	const previsao = partes(op.previsao);
	const termino = partes(op.termino);
	const ultima = operacoes[operacoes.length - 1];
	const unicos = (tipo) => {
		const vistos = new Map();
		for (const r of recursos) if (r.tipo === tipo && !vistos.has(String(r.codigo))) vistos.set(String(r.codigo), { codigo: n(r.cadastro) || n(r.codigo), nome: t(r.cadastro_nome) || t(r.nome) });
		return [...vistos.values()];
	};
	return {
		empresa,
		usuario: Object.fromEntries(Object.entries(usuario).map(([k, v]) => [k, t(v)])),
		ordem: {
			codigo: op.codigo, codigo_producao: t(op.cod_producao), lote: t(op.lote), lote_producao: n(op.lote_producao) || '', quantidade,
			situacao: SITUACOES[op.situacao === 'E' ? 'E' : op.situacao_calc] || '', urgente: op.urgente === 'S' ? 'Sim' : 'Não',
			inicio: inicio.data, inicio_hora: inicio.hora, inicio_completo: inicio.completo,
			previsao: previsao.data, previsao_hora: previsao.hora, previsao_completo: previsao.completo,
			termino: termino.data, termino_hora: termino.hora, termino_completo: termino.completo,
			produzido: ultima ? n(ultima.produzido) : 0, perdido: operacoes.reduce((s, o) => s + n(o.perdido), 0),
			tempo_previsto: duracao(operacoes.reduce((s, o) => s + n(o.segundos_previstos), 0)), tempo_gasto: duracao(operacoes.reduce((s, o) => s + n(o.segundos_gastos), 0)),
			observacoes: t(op.observacoes), setor: t(op.setor_acabado_nome), responsavel: t(op.responsavel_nome), barras: '',
			pedidos: [...new Set(pedidos.map((p) => t(p.numero || p.pedido)))].join(', '), clientes: [...new Set(pedidos.map((p) => t(p.cliente_nome)).filter(Boolean))].join(', '),
			quantidade_componentes: componentes.length, quantidade_operacoes: operacoes.length, quantidade_apontamentos: apontamentos.length,
			quantidade_pedidos: pedidos.length, quantidade_caracteristicas: caracteristicas.length, quantidade_imagens: imagens.length,
		},
		produto: {
			codigo: op.produto, descricao: t(produto.descricao || op.produto_descricao), descricao_reduzida: t(produto.descricao_reduzida), codigo_barras: t(produto.codigo_barras),
			referencia: t(produto.referencia || op.referencia), aplicacao: t(produto.aplicacao), marca: t(produto.marca), grupo: t(produto.grupo), mensagem: t(produto.mensagem),
			ncm: t(produto.ncm), classificacao_codigo: n(produto.classificacao_codigo) || '', local: t(produto.local), unidade: t(op.unidade),
			custo_medio: n(produto.custo_medio), ultimo_custo: n(produto.ultimo_custo), custo_medio_total: arred(n(produto.custo_medio) * quantidade),
			ultimo_custo_total: arred(n(produto.ultimo_custo) * quantidade), garantia_meses: n(produto.garantia_meses),
		},
		componentes_op: componentes.map((c) => ({
			...c, quantidade: n(c.quantidade), utilizado: n(c.utilizado), perdido: n(c.perdido), devolvido: n(c.devolvido), substituido: n(c.substituido),
			ultimo_custo: n(c.ultimo_custo), custo: n(c.custo), total: arred(n(c.quantidade) * n(c.custo)), classificacao_codigo: n(c.classificacao_codigo) || '',
		})),
		operacoes_op: operacoes.map((o) => ({
			codigo: o.id, sequencia: o.sequencia, descricao: t(o.descricao), situacao: SITUACOES_OPERACAO[t(o.situacao).toUpperCase()] || t(o.situacao), recurso: t(o.recurso), celula: t(o.celula),
			tempo_previsto: t(o.tempo_previsto), tempo_gasto: t(o.tempo_gasto), produzido: n(o.produzido), perdido: n(o.perdido), codigo_barras: t(o.cod_barras), barras: '',
			inicio_previsto: partes(o.inicio_previsto).completo, termino_previsto: partes(o.fim_previsto).completo,
		})),
		apontamentos_op: apontamentos.map((a) => ({
			...a, tempo_gasto: a.segundos === null || a.segundos === undefined ? '' : duracao(a.segundos),
			produzido: n(a.produzido), perdido: n(a.perdido), quantidade: n(a.produzido) + n(a.perdido),
		})),
		pedidos_op: pedidos.map((p) => ({
			numero: p.numero || p.pedido, codigo: p.pedido, cliente: t(p.cliente_nome), cliente_razao: t(p.cliente_razao), vendedor: t(p.vendedor), data: p.data || '',
			previsao_entrega: p.previsao_entrega || '', quantidade: p.quantidade === null || p.quantidade === undefined ? '' : n(p.quantidade), total: n(p.total),
		})),
		caracteristicas_op: caracteristicas.map((c) => {
			const valor = valorCaracteristica(c);
			// Unidade de contagem não diz nada numa característica de texto ("Preto fosco UND")
			const unidade = c.tipo === 'TEXTO' && /^UND?$/i.test(t(c.unidade)) ? '' : t(c.unidade);
			return { item: c.item, codigo: c.codigo, descricao: t(c.descricao), valor, unidade, valor_unidade: [valor, unidade].filter(Boolean).join(' ') };
		}),
		imagens_op: imagens.map((i) => ({ codigo: i.codigo, sequencia: i.sequencia, descricao: t(i.descricao), arquivo: '' })),
		recursos_op: recursos.map((r) => ({ item: r.item, codigo: r.codigo, nome: t(r.nome), tipo: r.tipo === 'M' ? 'Máquina' : 'Operador', tempo_previsto: t(r.tempo_previsto) })),
		maquinas_op: unicos('M'),
		operadores_op: unicos('O'),
	};
}

/** Code 128 em PNG (data:image/png), para a variável de imagem do código de barras. */
async function barras(texto) {
	const valor = t(texto).replace(/[^\x20-\x7e]/g, '');
	if (!valor) return '';
	const png = await require('bwip-js').toBuffer({ bcid: 'code128', text: valor, scale: 2, height: 10, paddingwidth: 8 });
	return `data:image/png;base64,${png.toString('base64')}`;
}

/** Foto gravada no banco, ou o arquivo da pasta de fotos do desktop, reduzida para o PDF. */
async function imagem(ordem, codigo) {
	const fotos = require('../../../controllers/compra/produto_fotos');
	const [l] = await consultar(`SELECT FOTO foto FROM ${PUB()}.fotos_producao WHERE CODIGO = :codigo AND PRODUCAO = :ordem`, { codigo, ordem });
	const c = fotos.conteudoFoto(l && l.foto);
	const lida = c.tipo === 'arquivo' ? await fotos.lerArquivo(c.nome.split(/[\\/]/).pop()) : c;
	if (!lida || !lida.buffer || !/^image\//.test(lida.mime)) return '';
	const jpg = await require('sharp')(lida.buffer, { failOn: 'none' }).rotate().resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
	return `data:image/jpeg;base64,${jpg.toString('base64')}`;
}

const usa = (texto, chave) => new RegExp(`\\{\\{\\s*${chave.replace('.', '\\.')}\\b`).test(texto);

/** Códigos de barras e imagens só são gerados quando o modelo os usa. */
async function completar(dados, texto) {
	const tentar = async (alvo, campo, gerar) => {
		try { alvo[campo] = await gerar(); } catch (e) { console.error(`Modelos de documentos: imagem da ordem ${dados.ordem.codigo} não gerada:`, e.message); }
	};
	if (usa(texto, 'ordem.barras')) await tentar(dados.ordem, 'barras', () => barras(dados.ordem.codigo));
	if (usa(texto, 'operacao.barras')) for (const o of dados.operacoes_op) await tentar(o, 'barras', () => barras(o.codigo_barras));
	if (usa(texto, 'imagem.arquivo')) for (const i of dados.imagens_op) if (i.codigo) await tentar(i, 'arquivo', () => imagem(dados.ordem.codigo, i.codigo));
}

/** Cabeçalho da ordem que o usuário pode ver, ou ErroProvedor 404. */
async function ordemVisivel(req, registro) {
	const id = Number(registro);
	const op = (await visibilidade.liberada(req, id, { proprias: true })) ? await require('../../../controllers/ppcp/ordens_producao_consulta').lerOrdem(id) : null;
	if (!op) throw new venda.ErroProvedor(404, `Ordem de produção ${String(registro).slice(0, 12)} não encontrada.`);
	return op;
}

/** { dados, registro, completar(texto do modelo) } da ordem. */
async function carregar(req, registro) {
	const { interno } = require('../../../controllers/ppcp/ordens_producao_consulta');
	const op = await ordemVisivel(req, registro);
	const id = n(op.codigo);
	const [empresa, [usuario], [produto], componentes, operacoes, apontamentos, pedidos, caracteristicas, imagens, recursos] = await Promise.all([
		venda.empresa(op.filial), seguro('usuário', lerUsuario(req.userId)), lerProduto(op), lerComponentes(id), interno.lerOperacoes(id), lerApontamentos(id),
		interno.lerPedidos(id), seguro('características', lerCaracteristicas(id)), seguro('imagens', lerImagens(id)), seguro('recursos', lerRecursos(id)),
	]);
	if (pedidos.length) {
		const totais = await seguro('totais dos pedidos', consultar(`SELECT CODIGO codigo, TOTAL_GERAL total FROM ${PRI()}.cad_orca WHERE CODIGO IN (:lista)`, { lista: pedidos.map((p) => n(p.pedido)) }));
		const porCodigo = new Map(totais.map((x) => [n(x.codigo), n(x.total)]));
		for (const p of pedidos) p.total = porCodigo.get(n(p.pedido)) || 0;
	}
	const dados = montarDados({ op, empresa, usuario, produto, componentes, operacoes, apontamentos, pedidos, caracteristicas, imagens, recursos });
	return { dados, registro: op, completar: (texto) => completar(dados, texto) };
}

/** Dados de exemplo para a prévia do editor. */
async function ficticio(req, filial) {
	const { empresa } = await livroFiscal.ficticio(req, filial);
	const operacao = (sequencia, descricao, recurso, celula, previsto, produzido) => ({
		id: 500 + sequencia, sequencia, descricao, situacao: produzido ? 'FINALIZADO' : 'NAO INICIADA', recurso, celula, tempo_previsto: previsto, tempo_gasto: produzido ? previsto : '00:00',
		segundos_previstos: Number(previsto.slice(0, 2)) * 3600 + Number(previsto.slice(3)) * 60, segundos_gastos: 0, produzido, perdido: 0, cod_barras: `108000000001${sequencia}`,
		inicio_previsto: '2026-12-01 08:00', fim_previsto: '2026-12-01 12:00',
	});
	const componente = (item, codigo, descricao, unidade, quantidade, custo) => ({
		item, codigo, descricao, descricao_reduzida: descricao, codigo_barras: '', referencia: `REF-${codigo}`, mensagem: '', ultimo_custo: custo, custo, ncm: '7308.90.10', classificacao_codigo: 12, unidade,
		setor: 'Almoxarifado', local: 'A-01', quantidade, utilizado: 0, perdido: 0, devolvido: 0, substituido: 0, substituto_codigo: '', substituto_descricao: '', lote: '',
	});
	const dados = montarDados({
		op: {
			codigo: 1080, cod_producao: 'P-1080', produto: 210, produto_descricao: 'Portão de aço 3,00 x 2,20 m', referencia: 'PA-300', unidade: 'UN', quantidade: 4, situacao: 'A', situacao_calc: 'N', urgente: 'N',
			inicio: '2026-12-01 08:00', previsao: '2026-12-05 18:00', termino: null, lote: 'L-2026-12', lote_producao: 0, observacoes: 'Conferir as medidas antes do corte.', setor_acabado_nome: 'Expedição', responsavel_nome: 'Responsável Exemplo',
		},
		empresa, usuario: { codigo: 1, nome: 'Usuário Exemplo', apelido: 'Usuário', email: 'usuario@exemplo.com.br', endereco: 'Rua das Flores, 10', bairro: 'Centro', cidade: 'Maringá', uf: 'PR', cep: '87013000', telefone: '4430000000', celular: '44900000000' },
		produto: {
			descricao: 'Portão de aço 3,00 x 2,20 m', descricao_reduzida: 'Portão 3,00 x 2,20', codigo_barras: '7890000000017', referencia: 'PA-300', aplicacao: 'Entrada de veículos', marca: 'Marca Exemplo', grupo: 'Portões',
			mensagem: 'Produto sob medida', ncm: '7308.30.00', classificacao_codigo: 12, local: 'E-02', custo_medio: 850, ultimo_custo: 870, garantia_meses: 12,
		},
		componentes: [componente(1, 301, 'Tubo de aço 50 x 30 mm', 'M', 72, 18.5), componente(2, 302, 'Chapa de aço 2 mm', 'KG', 96, 9.8), componente(3, 303, 'Tinta esmalte cinza', 'LT', 6, 32)],
		operacoes: [operacao(1, 'Corte dos tubos', 'Serra de fita', 'Corte', '02:00', 4), operacao(2, 'Solda da estrutura', 'Solda MIG', 'Solda', '04:30', 0), operacao(3, 'Pintura', 'Cabine de pintura', 'Pintura', '03:00', 0)],
		apontamentos: [{ codigo: 900, sequencia: 1, operacao: 'Corte dos tubos', tempo_previsto: '02:00', data_inicio: '2026-12-01', hora_inicio: '08:00', data_termino: '2026-12-01', hora_termino: '10:00', segundos: 7200, produzido: 4, perdido: 0 }],
		pedidos: [{ pedido: 1520, numero: 1520, cliente_nome: 'Cliente Exemplo', cliente_razao: 'Cliente Exemplo Ltda', vendedor: 'Vendedor Exemplo', data: '2026-11-25', previsao_entrega: '2026-12-10', quantidade: 4, total: 6800 }],
		caracteristicas: [{ item: 1, codigo: 1, descricao: 'Comprimento', unidade: 'MM', tipo: 'NUMERO', valor: 3000 }, { item: 2, codigo: 2, descricao: 'Cor', unidade: 'UN', tipo: 'TEXTO', valor_texto: 'Cinza' }],
		imagens: [{ codigo: 0, sequencia: 1, descricao: 'Desenho do portão' }],
		recursos: [{ item: 1, codigo: 1, nome: 'Serra de fita', tipo: 'M', cadastro: 1, cadastro_nome: 'Serra de fita', tempo_previsto: '02:00' }, { item: 2, codigo: 9, nome: 'Montador', tipo: 'O', cadastro: 2, cadastro_nome: 'Montador Exemplo', tempo_previsto: '04:30' }],
	});
	const desenho = '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300"><rect width="480" height="300" fill="#eef1f4"/><rect x="90" y="60" width="300" height="180" fill="none" stroke="#375265" stroke-width="8"/><path d="M165 60V240M240 60V240M315 60V240" stroke="#375265" stroke-width="5"/></svg>';
	const texto = '{{ordem.barras}}{{operacao.barras}}';
	await completar(dados, texto);
	dados.imagens_op[0].arquivo = await require('sharp')(Buffer.from(desenho)).png().toBuffer().then((b) => `data:image/png;base64,${b.toString('base64')}`).catch(() => '');
	return dados;
}

module.exports = { TIPO, carregar, ordemVisivel, ficticio, montarDados, completar, barras };
