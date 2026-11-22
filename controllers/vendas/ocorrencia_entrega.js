const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const banco = require('../../services/vendas/ocoren/banco');
const codigos = require('../../services/vendas/ocoren/codigos');
const servico = require('../../services/vendas/ocoren/importacao');
const filtrosOcorrencia = require('./ocorrencia_entrega_filtros');

/*
 * Vendas > Ocorrências de entrega: importação do arquivo OCOREN das transportadoras (layouts 3.1 e 5.0), consulta das
 * ocorrências, vínculo/reprocessamento das pendentes, configurador dos códigos e dados dos relatórios do desktop.
 * Regras: services/vendas/ocoren/importacao.js; decisões: docs/ocoren/decisoes.md.
 *
 * Permissão 486 - Arquivo OCORREN (Venda e Faturamento > Compra > Arquivos Transportadora no desktop):
 *   .01 Acessar (importar o arquivo — quem já importa no desktop continua importando)
 *   .02 Consultar ocorrências   .03 Vincular/reprocessar   .04 Relatórios (relatórios e exportação sem paginação)
 *   .05 Configurar ocorrências (gravar o efeito e os avisos dos códigos; a consulta dos códigos vale com .01, .02 ou .05)
 * Visibilidade por empresa (filial): só as ocorrências das empresas liberadas ao usuário; registro de outra → 404.
 */

const PERMISSOES = { importar: '486.01', consultar: '486.02', vincular: '486.03', relatorios: '486.04', configurar: '486.05' };
const FUNCOES = { '486.01': 'Acessar', '486.02': 'Consultar ocorrências', '486.03': 'Vincular/reprocessar', '486.04': 'Relatórios', '486.05': 'Configurar ocorrências' };
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Compra &gt; Arquivos Transportadora &gt; 486 - Arquivo OCORREN';

const pode = (req, codigo) => helper.verificarPermissao(codigo, req.userId);
function semPermissao(res, acao, codigo) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${FUNCOES[codigo]} (${codigo})</small>`,
	});
}

function erroHttp(res, erro, padrao) {
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	const conhecido = erro instanceof banco.ErroOcoren;
	const status = conhecido && erro.status >= 400 && erro.status < 600 ? erro.status : 500;
	if (status >= 500) console.error(padrao, erro && (erro.stack || erro.message || erro));
	return res.status(status).json({ message: status >= 500 ? padrao : erro.message, ...(conhecido && erro.detalhes ? erro.detalhes : {}) });
}

const { PRI, PUB, consultar } = banco;

const LOG_ARQUIVO = {
	tabela: 'arquivo_ocoren', entidade: 'Arquivo OCOREN',
	rotulos: { nome: 'Arquivo', layout: 'Layout', transportadora: 'Transportadora', ocorrencias: 'Ocorrências', aplicadas: 'Aplicadas', repetidas: 'Repetidas', pendentes: 'Pendentes', ignoradas: 'Ignoradas (empresa não liberada)', erros: 'Linhas com erro' },
};
const LOG_RASTREIO = {
	tabela: 'codigo_rastreamento', entidade: 'Rastreio da nota',
	rotulos: { pedido: 'Pedido', cod_rastreio: 'Código de rastreio', coleta: 'Data da coleta', entrega: 'Data da entrega', previsao: 'Previsão de entrega' },
};
const LOG_OCORRENCIA = {
	tabela: 'ocorrencia_entrega', entidade: 'Ocorrência de entrega',
	rotulos: { situacao: 'Situação', nota: 'Nota', pedido: 'Pedido' },
};
const LOG_CODIGO = {
	tabela: 'ocorrencia_entrega_codigo', entidade: 'Código de ocorrência de entrega',
	rotulos: { efeito: 'Efeito', avisar_vendedor: 'Avisar o vendedor do pedido', avisar_usuarios: 'Avisar os colaboradores', avisar_grupos: 'Avisar os grupos de usuários' },
};
/** "1 ocorrência aplicada" / "2 ocorrências aplicadas": número com o singular ou o plural certo. */
const plural = (n, um, varios) => `${Number(n) || 0} ${Number(n) === 1 ? um : varios}`;
const codigoLog = (c) => ({ efeito: codigos.EFEITOS[c.efeito], avisar_vendedor: c.avisar_vendedor, avisar_usuarios: c.avisar_usuarios.join(', '), avisar_grupos: c.avisar_grupos.join(', ') });

/** Arquivo enviado pela tela: { nome, conteudo (base64) }. */
function arquivoDoCorpo(req) {
	const b = req.body || {};
	const nome = String(b.nome || '').trim().slice(0, 150);
	const erros = [];
	if (!nome) erros.push('Escolha o arquivo OCOREN.');
	else if (!/\.(txt|ocoren|ocorren|edi|dat)$/i.test(nome) && /\.[a-z0-9]{2,5}$/i.test(nome)) erros.push('O arquivo OCOREN é um texto (.txt).');
	const buffer = Buffer.from(String(b.conteudo || ''), 'base64');
	if (!buffer.length) erros.push('O arquivo está vazio.');
	if (erros.length) throw new banco.ErroOcoren(422, erros.join('<br>'), { erros });
	return { nome, buffer };
}

// ---------------------------------------------------------------- importação

/** POST /ocorrencias_entrega/previa — lê o arquivo e mostra o que será feito, sem gravar. */
module.exports.previa = async function (req, res) {
	try {
		if (!(await pode(req, PERMISSOES.importar))) return semPermissao(res, 'importar o arquivo OCOREN', PERMISSOES.importar);
		res.json(await servico.previa(req, arquivoDoCorpo(req)));
	} catch (erro) {
		erroHttp(res, erro, 'Erro ao ler o arquivo OCOREN.');
	}
};

/** POST /ocorrencias_entrega/importar — grava o arquivo, aplica os efeitos e avisa (uma transação por arquivo). */
module.exports.importar = async function (req, res) {
	try {
		if (!(await pode(req, PERMISSOES.importar))) return semPermissao(res, 'importar o arquivo OCOREN', PERMISSOES.importar);
		const arquivo = arquivoDoCorpo(req);
		const r = await servico.importar(req, arquivo);
		// Depois do commit: auditoria, log do desktop e avisos (falha neles nunca desfaz a importação)
		await auditoria.registrar(req, {
			...LOG_ARQUIVO, registroId: r.arquivoId, acao: 'I', descricao: arquivo.nome,
			depois: {
				nome: arquivo.nome, layout: r.layout, transportadora: `${r.transportadora.cnpj} ${r.transportadora.nome}`.trim(), ocorrencias: r.resumo.ocorrencias,
				aplicadas: r.resumo.aplicar, repetidas: r.resumo.repetidas, pendentes: r.resumo.pendentes, ignoradas: r.resumo.ignoradas, erros: r.resumo.erros,
			},
		});
		for (const a of r.aplicadas) {
			if (a.jaNoHistorico) continue;
			await auditoria.registrar(req, { ...LOG_RASTREIO, registroId: a.rastreamentoId, acao: a.antes ? 'A' : 'I', antes: a.antes, depois: a.depois, descricao: `NF ${a.ocorrencia.numero_nf} - ocorrência ${a.ocorrencia.codigo}` });
		}
		await auditoria.logDesktop(req, '5', `ARQUIVO OCORREN PROCESSADO COM SUCESSO: ${arquivo.nome}`);
		const avisos = await servico.avisar(r.aplicadas, r.arquivoId);
		res.status(201).json({
			arquivo_id: r.arquivoId, layout: r.layout, resumo: r.resumo, linhas: r.linhas, erros: r.erros, avisos,
			message: `Arquivo importado: ${plural(r.resumo.aplicar, 'ocorrência aplicada', 'ocorrências aplicadas')}, ${plural(r.resumo.pendentes, 'pendente', 'pendentes')}, ${plural(r.resumo.repetidas, 'repetida', 'repetidas')}.`,
		});
	} catch (erro) {
		erroHttp(res, erro, 'Erro ao importar o arquivo OCOREN.');
	}
};

// ---------------------------------------------------------------- consulta

const ORDENACOES = {
	id: 'oe.ID', data_hora: 'oe.DATA_HORA', codigo: 'oe.CODIGO', numero_nf: 'oe.NUMERO_NF', cliente_nome: 'cliente_nome',
	transportadora_nome: 'transportadora_nome', situacao: 'oe.SITUACAO', filial: 'oe.FILIAL', pedido_id: 'oe.PEDIDO_ID', vendedor_nome: 'v.NOME',
	efeito: 'oe.EFEITO', texto_livre: 'oe.TEXTO_LIVRE', codigo_observacao: 'oe.CODIGO_OBSERVACAO', previsao: 'r.DATA_PREVISAO_ENTREGA',
	coleta: 'r.DATA_COLETA', entrega: 'r.DATA_ENTREGA', ct_numero: 'oe.CT_NUMERO', arquivo_id: 'oe.ARQUIVO_ID', importado_em: 'a.IMPORTADO_EM', usuario_nome: 'u.NOME',
};

const FROM = () => `
	  FROM ${PRI()}.ocorrencia_entrega oe
	  JOIN ${PRI()}.arquivo_ocoren a ON a.ID = oe.ARQUIVO_ID
	  LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = oe.FILIAL
	  LEFT JOIN ${PRI()}.cad_nf n ON n.CODIGO = oe.NOTA_ID
	  LEFT JOIN ${PRI()}.series sn ON sn.CODIGO = n.SERIE AND sn.FILIAL = n.FILIAL
	  LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = oe.PEDIDO_ID
	  LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = n.CODIGO_CLI_FOR AND n.CLI_FOR = 'C'
	  LEFT JOIN ${PUB()}.cad_forn t ON t.CODIGO = oe.TRANSPORTADORA_ID
	  LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = o.VENDEDOR
	  LEFT JOIN ${PUB()}.cad_vend u ON u.CODIGO = oe.USUARIO_ID
	  LEFT JOIN ${PRI()}.codigo_rastreamento r ON r.CODIGO = oe.RASTREAMENTO_ID`;

const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
const inteiros = (v) => String(v || '').split(',').map((x) => parseInt(x, 10)).filter((x) => Number.isInteger(x) && x > 0);
const textos = (v, validos) => String(v || '').split(',').map((x) => x.trim().toUpperCase()).filter((x) => validos.includes(x));
const escaparLike = (t) => String(t).replace(/[\\%_]/g, (c) => '\\' + c);
const dataRastreio = (campo) => `IF(r.${campo} IS NULL OR r.${campo} < '1900-01-01', NULL, DATE_FORMAT(r.${campo}, '%Y-%m-%d %H:%i:%s'))`;

/** WHERE da listagem a partir da querystring. Lança ErroFiltro para filtro avançado inválido. */
async function condicoes(req) {
	const q = req.query;
	const w = [`1 = 1${await filiais.condicao(req, 'oe.FILIAL')}`];
	const repl = {};
	const di = dataIso(q.data_inicial);
	const df = dataIso(q.data_final);
	if (di) { repl.di = `${di} 00:00:00`; w.push('oe.DATA_HORA >= :di'); }
	if (df) { repl.df = `${df} 23:59:59`; w.push('oe.DATA_HORA <= :df'); }
	const empresas = inteiros(q.empresa);
	if (empresas.length) { repl.empresas = empresas; w.push('oe.FILIAL IN (:empresas)'); }
	// Transportadora como a busca de fornecedores devolve (codificada quando a empresa usa COD_HASHED)
	const transp = inteiros(String(q.transportadora || '').split(',').map((x) => helper.verificarDecodificarPk(x.trim())).join(','));
	if (transp.length) { repl.transp = transp; w.push('oe.TRANSPORTADORA_ID IN (:transp)'); }
	const cliente = parseInt(q.cliente, 10);
	if (cliente > 0) { repl.cliente = cliente; w.push("n.CLI_FOR = 'C' AND n.CODIGO_CLI_FOR = :cliente"); }
	const arquivo = parseInt(q.arquivo, 10);
	if (arquivo > 0) { repl.arquivo = arquivo; w.push('oe.ARQUIVO_ID = :arquivo'); }
	const nota = parseInt(q.nota, 10);
	if (nota > 0) { repl.nota = nota; w.push('oe.NOTA_ID = :nota'); }
	const pedido = parseInt(q.pedido, 10);
	if (pedido > 0) { repl.pedido = pedido; w.push('oe.PEDIDO_ID = :pedido'); }
	const efeitos = textos(q.efeito, Object.keys(codigos.EFEITOS));
	if (efeitos.length) { repl.efeitos = efeitos; w.push('oe.EFEITO IN (:efeitos)'); }
	// "pendente" = N, M e E
	const situacoes = textos(String(q.situacao || '').replace(/pendente/i, 'N,M,E'), ['A', 'N', 'M', 'E']);
	if (situacoes.length) { repl.situacoes = situacoes; w.push('oe.SITUACAO IN (:situacoes)'); }
	const cods = String(q.codigo || '').split(',').map(codigos.normalizar).filter(Boolean);
	if (cods.length) { repl.cods = cods; w.push('oe.CODIGO IN (:cods)'); }
	// Só a última ocorrência de cada nota (as pendentes contam uma a uma)
	if (q.ultima_por_nota === '1' || q.ultima_por_nota === 'S') {
		w.push(`(oe.NOTA_ID IS NULL OR NOT EXISTS (SELECT 1 FROM ${PRI()}.ocorrencia_entrega x WHERE x.NOTA_ID = oe.NOTA_ID
			AND (x.DATA_HORA > oe.DATA_HORA OR (x.DATA_HORA = oe.DATA_HORA AND x.ID > oe.ID))))`);
	}
	const texto = String(q.texto || '').trim().slice(0, 100);
	if (texto) {
		repl.texto = `%${escaparLike(texto)}%`;
		const partes = ['c.NOME LIKE :texto', 'oe.TEXTO_LIVRE LIKE :texto', 't.RAZAO_SOCIAL LIKE :texto', 't.NOME_FANTASIA LIKE :texto', 'oe.DESCRICAO LIKE :texto', 'a.NOME_ARQUIVO LIKE :texto'];
		if (/^\d{1,12}$/.test(texto)) { repl.textoNumero = Number(texto); partes.push('oe.NUMERO_NF = :textoNumero', 'oe.PEDIDO_ID = :textoNumero'); }
		w.push(`(${partes.join(' OR ')})`);
	}
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtrosOcorrencia.campos(), { permitido: await filtrosOcorrencia.permitido(req) });
		if (compilado.sql) { w.push(compilado.sql); Object.assign(repl, compilado.repl); }
	}
	return { sql: w.join(' AND '), repl };
}

const SELECT = () => `SELECT oe.ID id, oe.ARQUIVO_ID arquivo_id, oe.LINHA linha, DATE_FORMAT(oe.DATA_HORA, '%Y-%m-%d %H:%i:%s') data_hora,
	oe.CODIGO codigo, oe.DESCRICAO descricao_ocorrencia, oe.EFEITO efeito, oe.CODIGO_OBSERVACAO codigo_observacao, oe.TEXTO_LIVRE texto_livre,
	oe.SITUACAO situacao, oe.MENSAGEM mensagem, oe.FILIAL filial, e.NOME_REDUZ empresa_nome, oe.CNPJ_EMISSOR cnpj_emissor, oe.SERIE serie,
	TRIM(sn.SERIE) nota_serie, oe.NUMERO_NF numero_nf, oe.NOTA_ID nota_id, oe.PEDIDO_ID pedido_id, n.CODIGO_CLI_FOR cliente_id, IF(n.CLI_FOR = 'C', c.NOME, NULL) cliente_nome,
	o.VENDEDOR vendedor_id, v.NOME vendedor_nome, oe.TRANSPORTADORA_ID transportadora_id, oe.TRANSPORTADORA_CNPJ transportadora_cnpj,
	COALESCE(NULLIF(TRIM(t.NOME_FANTASIA), ''), t.RAZAO_SOCIAL) transportadora_nome, oe.CT_FILIAL ct_filial, oe.CT_SERIE ct_serie, oe.CT_NUMERO ct_numero,
	oe.REDESPACHO_CNPJ redespacho_cnpj, oe.REDESPACHO_TEXTO redespacho_texto, oe.RASTREAMENTO_ID rastreamento_id,
	${dataRastreio('DATA_PREVISAO_ENTREGA')} previsao, ${dataRastreio('DATA_COLETA')} coleta, ${dataRastreio('DATA_ENTREGA')} entrega,
	a.NOME_ARQUIVO nome_arquivo, a.LAYOUT layout, DATE_FORMAT(a.IMPORTADO_EM, '%Y-%m-%d %H:%i:%s') importado_em, oe.USUARIO_ID usuario_id,
	COALESCE(NULLIF(TRIM(u.NOME), ''), u.APELIDO) usuario_nome`;

/*
 * `serie` é a série que a tela mostra ao lado do número: a da nota vinculada (série fiscal, ex.: 88068/1) e, sem nota,
 * a que veio no arquivo. `serie_arquivo` guarda a do arquivo e `serie_diferente` avisa quando ela não é a da nota
 * (vínculo manual a uma nota de outra série) — a prévia mostra as duas.
 */
function linhaPublica(l) {
	const { nota_serie: serieNota, ...resto } = l;
	const serieArquivo = String(l.serie || '').trim();
	const serieVinculada = l.nota_id ? String(serieNota || '').trim() : '';
	return {
		...resto,
		serie: serieVinculada || serieArquivo,
		serie_arquivo: serieArquivo,
		serie_diferente: !!serieVinculada && !!serieArquivo && !servico.serieIgual(serieArquivo, serieVinculada),
		descricao: codigos.textoDesktop(l.codigo),
		efeito_texto: codigos.EFEITOS[l.efeito] || l.efeito,
		situacao_texto: servico.SITUACOES[l.situacao] || l.situacao,
		observacao_texto: codigos.OBSERVACOES[l.codigo_observacao] || '',
		empresa_nome: l.filial ? `${l.filial} - ${String(l.empresa_nome || '').trim()}` : '',
		cliente_nome: l.cliente_nome ? String(l.cliente_nome).trim() : '',
		transportadora_nome: String(l.transportadora_nome || '').trim(),
		vendedor_nome: String(l.vendedor_nome || '').trim(),
		usuario_nome: String(l.usuario_nome || '').trim(),
	};
}

/** GET /ocorrencias_entrega — listagem paginada. */
module.exports.index = async function (req, res) {
	try {
		if (!(await pode(req, PERMISSOES.consultar))) return semPermissao(res, 'consultar as ocorrências de entrega', PERMISSOES.consultar);
		const q = req.query;
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit === -1 && !(await pode(req, PERMISSOES.relatorios))) return semPermissao(res, 'exportar as ocorrências de entrega', PERMISSOES.relatorios);
		const filtro = await condicoes(req);
		const [{ total }] = await consultar(`SELECT COUNT(*) total ${FROM()} WHERE ${filtro.sql}`, filtro.repl);
		if (q.somente_total === '1') return res.json({ total: Number(total) });
		const escolhidas = q.colunas ? colunasGrid.colunasValidas(filtrosOcorrencia.colunas(), q.colunas) : [];
		let ordem = 'oe.DATA_HORA DESC, oe.ID DESC';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
			if (pedida && ORDENACOES[pedida.campo]) ordem = `${ORDENACOES[pedida.campo]} ${direcao}, oe.ID DESC`;
		} catch (e) { /* ordem inválida: usa a padrão */ }
		const paginacao = limit === -1 ? '' : ` LIMIT ${limit > 0 ? Math.min(limit, 1000) : 100} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`;
		const linhas = await consultar(`${SELECT()} ${FROM()} WHERE ${filtro.sql} ORDER BY ${ordem}${paginacao}`, filtro.repl);
		res.json({ total: Number(total), colunas: escolhidas, data: linhas.map(linhaPublica) });
	} catch (erro) {
		erroHttp(res, erro, 'Erro ao listar as ocorrências de entrega.');
	}
};

/** GET /ocorrencias_entrega/filtros — catálogo do filtro avançado. */
module.exports.filtros = async function (req, res) {
	if (!(await pode(req, PERMISSOES.consultar))) return semPermissao(res, 'consultar as ocorrências de entrega', PERMISSOES.consultar);
	return filtrosOcorrencia.catalogo(req, res);
};

/** GET /ocorrencias_entrega/:id — a ocorrência e a linha do tempo da nota (todo o histórico do rastreio, de qualquer origem). */
module.exports.show = async function (req, res) {
	try {
		if (!(await pode(req, PERMISSOES.consultar))) return semPermissao(res, 'consultar as ocorrências de entrega', PERMISSOES.consultar);
		const id = Number(req.params.id) || 0;
		const [l] = await consultar(`${SELECT()} ${FROM()} WHERE oe.ID = :id${await filiais.condicao(req, 'oe.FILIAL')}`, { id });
		if (!l) return res.status(404).json({ message: 'Ocorrência não encontrada ou de empresa não liberada para você (Cadastros > Colaboradores > Liberação de filial).' });
		const linhaTempo = l.nota_id ? await consultar(`SELECT h.ID id, DATE_FORMAT(h.DATA_HORA_ARQUIVO, '%Y-%m-%d %H:%i:%s') data_hora,
			DATE_FORMAT(h.DATA_HORA_ACAO, '%Y-%m-%d %H:%i:%s') registrado_em, h.ORIGEM_ACAO origem, h.TIPO_ACAO tipo, h.DESCRICAO descricao,
			COALESCE(NULLIF(TRIM(u.NOME), ''), u.APELIDO, '') usuario
			FROM ${PRI()}.historico_codigo_rastreamento h
			JOIN ${PRI()}.codigo_rastreamento r ON r.CODIGO = h.CODIGO_RASTREAMENTO_ID
			LEFT JOIN ${PUB()}.cad_vend u ON u.CODIGO = h.USUARIO_ID
			WHERE r.COD_NF = :nota ORDER BY COALESCE(h.DATA_HORA_ARQUIVO, h.DATA_HORA_ACAO) DESC, h.ID DESC`, { nota: l.nota_id }) : [];
		res.json({ data: linhaPublica(l), linha_tempo: linhaTempo });
	} catch (erro) {
		erroHttp(res, erro, 'Erro ao consultar a ocorrência de entrega.');
	}
};

/** GET /ocorrencias_entrega/arquivos — arquivos importados (com as contagens). */
module.exports.arquivos = async function (req, res) {
	try {
		if (!(await pode(req, PERMISSOES.consultar))) return semPermissao(res, 'consultar as ocorrências de entrega', PERMISSOES.consultar);
		const q = req.query;
		const w = ['1 = 1'];
		const repl = {};
		const di = dataIso(q.data_inicial); const df = dataIso(q.data_final);
		if (di) { repl.di = `${di} 00:00:00`; w.push('a.IMPORTADO_EM >= :di'); }
		if (df) { repl.df = `${df} 23:59:59`; w.push('a.IMPORTADO_EM <= :df'); }
		// Usuário sem todas as empresas só vê arquivos com alguma ocorrência de empresa liberada a ele
		const filial = await filiais.condicao(req, 'x.FILIAL');
		if (filial) w.push(`EXISTS (SELECT 1 FROM ${PRI()}.ocorrencia_entrega x WHERE x.ARQUIVO_ID = a.ID${filial})`);
		const limit = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 500);
		const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${PRI()}.arquivo_ocoren a WHERE ${w.join(' AND ')}`, repl);
		const data = await consultar(`SELECT a.ID id, a.NOME_ARQUIVO nome, a.LAYOUT layout, a.TRANSPORTADORA_CNPJ transportadora_cnpj, a.TRANSPORTADORA_ID transportadora_id,
			COALESCE(NULLIF(TRIM(t.NOME_FANTASIA), ''), t.RAZAO_SOCIAL, a.TRANSPORTADORA_NOME) transportadora_nome, DATE_FORMAT(a.DATA_ARQUIVO, '%Y-%m-%d %H:%i:%s') data_arquivo,
			a.QTD_LINHAS qtd_linhas, a.QTD_OCORRENCIAS qtd_ocorrencias, a.QTD_APLICADAS qtd_aplicadas, a.QTD_REPETIDAS qtd_repetidas, a.QTD_PENDENTES qtd_pendentes,
			a.QTD_IGNORADAS qtd_ignoradas, a.QTD_ERROS qtd_erros, a.ERROS erros, a.USUARIO_ID usuario_id, COALESCE(NULLIF(TRIM(u.NOME), ''), u.APELIDO) usuario_nome,
			DATE_FORMAT(a.IMPORTADO_EM, '%Y-%m-%d %H:%i:%s') importado_em
			FROM ${PRI()}.arquivo_ocoren a
			LEFT JOIN ${PUB()}.cad_forn t ON t.CODIGO = a.TRANSPORTADORA_ID
			LEFT JOIN ${PUB()}.cad_vend u ON u.CODIGO = a.USUARIO_ID
			WHERE ${w.join(' AND ')} ORDER BY a.IMPORTADO_EM DESC, a.ID DESC LIMIT ${limit} OFFSET ${offset}`, repl);
		res.json({ total: Number(total), data: data.map((a) => ({ ...a, erros: a.erros ? JSON.parse(a.erros) : [] })) });
	} catch (erro) {
		erroHttp(res, erro, 'Erro ao listar os arquivos OCOREN importados.');
	}
};

// ---------------------------------------------------------------- pendentes

/** POST /ocorrencias_entrega/:id/vincular { nota } — vincula a ocorrência pendente à nota escolhida e aplica o efeito. */
module.exports.vincular = async function (req, res) {
	try {
		if (!(await pode(req, PERMISSOES.vincular))) return semPermissao(res, 'vincular ocorrências de entrega', PERMISSOES.vincular);
		// Código como a busca de notas devolve (codificado quando a empresa usa COD_HASHED)
		const nota = Number(helper.verificarDecodificarPk(String((req.body || {}).nota || ''))) || 0;
		if (!nota) return res.status(422).json({ message: 'Escolha a nota a vincular.', erros: ['Escolha a nota a vincular.'] });
		const antes = await servico.ocorrencia(req.params.id);
		const r = await servico.vincular(req, req.params.id, nota);
		await auditoria.registrar(req, {
			...LOG_OCORRENCIA, registroId: r.ocorrenciaId, acao: 'A', descricao: `NF ${r.ocorrencia.numero_nf} - ocorrência ${r.ocorrencia.codigo}`,
			antes: antes ? { situacao: servico.SITUACOES[antes.situacao], nota: antes.nota_id || '', pedido: antes.pedido_id || '' } : null,
			depois: { situacao: servico.SITUACOES.A, nota: r.nota.nota, pedido: Number(r.nota.pedido) || '' },
		});
		if (!r.jaNoHistorico) await auditoria.registrar(req, { ...LOG_RASTREIO, registroId: r.rastreamentoId, acao: r.antes ? 'A' : 'I', antes: r.antes, depois: r.depois, descricao: `NF ${r.ocorrencia.numero_nf}` });
		await servico.avisar([r], r.ocorrencia.arquivo_id);
		res.json({ message: `Ocorrência vinculada à nota ${servico.textoNota(r.nota.numero, r.nota.serie)}.`, nota_id: r.nota.nota, rastreamento_id: r.rastreamentoId });
	} catch (erro) {
		erroHttp(res, erro, 'Erro ao vincular a ocorrência de entrega.');
	}
};

/** POST /ocorrencias_entrega/reprocessar { ids: [] } — tenta casar de novo as pendentes escolhidas. */
module.exports.reprocessar = async function (req, res) {
	try {
		if (!(await pode(req, PERMISSOES.vincular))) return semPermissao(res, 'reprocessar ocorrências de entrega', PERMISSOES.vincular);
		const ids = Array.isArray((req.body || {}).ids) ? req.body.ids : [];
		if (!ids.length) return res.status(422).json({ message: 'Escolha as ocorrências pendentes a reprocessar.', erros: ['Escolha as ocorrências pendentes a reprocessar.'] });
		const r = await servico.reprocessar(req, ids);
		for (const a of r.aplicadas) {
			await auditoria.registrar(req, { ...LOG_OCORRENCIA, registroId: a.ocorrenciaId, acao: 'A', descricao: `NF ${a.ocorrencia.numero_nf} - reprocessada`,
				antes: { situacao: servico.SITUACOES[a.ocorrencia.situacao], nota: '' }, depois: { situacao: servico.SITUACOES.A, nota: a.nota.nota, pedido: Number(a.nota.pedido) || '' } });
			if (!a.jaNoHistorico) await auditoria.registrar(req, { ...LOG_RASTREIO, registroId: a.rastreamentoId, acao: a.antes ? 'A' : 'I', antes: a.antes, depois: a.depois, descricao: `NF ${a.ocorrencia.numero_nf}` });
		}
		if (r.aplicadas.length) await servico.avisar(r.aplicadas, r.aplicadas[0].ocorrencia.arquivo_id);
		const vinculadas = plural(r.aplicadas.length, 'ocorrência vinculada', 'ocorrências vinculadas');
		const pendentes = r.continuam.length === 1 ? '1 continua pendente' : `${r.continuam.length} continuam pendentes`;
		res.json({ aplicadas: r.aplicadas.length, continuam: r.continuam, message: r.continuam.length ? `${vinculadas}; ${pendentes}.` : `${vinculadas}.` });
	} catch (erro) {
		erroHttp(res, erro, 'Erro ao reprocessar as ocorrências de entrega.');
	}
};

// ---------------------------------------------------------------- entrega marcada sem arquivo

/**
 * POST /expedicao/nf/:id (rota antiga, decisão 16) — marca a nota como entregue pela mesma rotina das ocorrências
 * (servico.registrarEntrega). Contrato mantido: :id = código da nota, sem corpo; a resposta é o rastreio da nota com os
 * campos de antes (codigo, cod_orcamento, cod_nf, cod_rastreio, data_coleta, data_previsao_entrega, data_entrega,
 * data_cadastro, observacoes, valor_declarado) mais message, ja_entregue, rastreamento_id, historico_id e integracoes.
 * Passou a exigir 486.01 (a mesma de quem importa o arquivo), empresa da nota liberada (404) e nota própria e não cancelada (422).
 */
module.exports.marcarEntregue = async function (req, res) {
	try {
		if (!(await pode(req, PERMISSOES.importar))) return semPermissao(res, 'marcar a entrega da nota', PERMISSOES.importar);
		const nota = Number(helper.verificarDecodificarPk(String(req.params.id || ''))) || 0;
		if (!nota) return res.status(422).json({ message: 'Informe a nota.', erros: ['Informe a nota.'] });
		const r = await servico.registrarEntrega(req, nota);
		if (!r.jaEntregue) {
			// Depois do commit: auditoria e avisos (falha neles nunca desfaz a gravação)
			if (!r.jaNoHistorico) await auditoria.registrar(req, { ...LOG_RASTREIO, registroId: r.rastreamentoId, acao: r.antes ? 'A' : 'I', antes: r.antes, depois: r.depois, descricao: `NF ${r.nota.numero} - entrega marcada (ocorrência ${r.ocorrencia.codigo})` });
			await servico.avisar([r]);
		}
		res.json({
			...(r.rastreio || {}),
			message: r.jaEntregue ? `A nota ${r.nota.numero} já estava marcada como entregue.` : `Nota ${r.nota.numero} marcada como entregue.`,
			ja_entregue: r.jaEntregue, rastreamento_id: r.rastreamentoId, historico_id: r.historicoId, integracoes: r.integracoes,
		});
	} catch (erro) {
		erroHttp(res, erro, 'Erro ao marcar a entrega da nota.');
	}
};

// ---------------------------------------------------------------- configurador

/**
 * Nomes dos colaboradores e grupos avisados (para a tela mostrar sem outra consulta): avisar_usuarios_detalhe e
 * avisar_grupos_detalhe [{ codigo, nome }], com o código como as buscas devolvem (codificado se COD_HASHED).
 */
async function nomesDosAvisos(lista) {
	const usuarios = [...new Set(lista.flatMap((c) => c.avisar_usuarios))];
	const grupos = [...new Set(lista.flatMap((c) => c.avisar_grupos))];
	const nomesUsuarios = new Map(usuarios.length ? (await consultar(`SELECT CODIGO c, COALESCE(NULLIF(TRIM(NOME), ''), APELIDO, '') n FROM ${PUB()}.cad_vend WHERE CODIGO IN (:u)`, { u: usuarios }))
		.map((x) => [Number(x.c), String(x.n || '').trim()]) : []);
	const nomesGrupos = new Map(grupos.length ? (await consultar(`SELECT ID c, TRIM(DESCRICAO) n FROM ${PRI()}.grupo_usuario WHERE ID IN (:g)`, { g: grupos }))
		.map((x) => [Number(x.c), String(x.n || '').trim()]) : []);
	const detalhe = (ids, nomes, rotulo) => ids.map((id) => ({ codigo: helper.verificarCodificarPk(id), nome: nomes.get(Number(id)) || `${rotulo} ${id}` }));
	return lista.map((c) => ({
		...c,
		avisar_usuarios_detalhe: detalhe(c.avisar_usuarios, nomesUsuarios, 'Colaborador'),
		avisar_grupos_detalhe: detalhe(c.avisar_grupos, nomesGrupos, 'Grupo'),
	}));
}

/** GET /ocorrencias_entrega/codigos — todos os códigos com o efeito e os avisos (padrão ou configurado). */
module.exports.codigos = async function (req, res) {
	try {
		if (!(await pode(req, PERMISSOES.consultar)) && !(await pode(req, PERMISSOES.importar)) && !(await pode(req, PERMISSOES.configurar))) return semPermissao(res, 'consultar os códigos de ocorrência', PERMISSOES.consultar);
		const lista = [...(await servico.configuracao()).values()].sort((a, b) => Number(a.codigo) - Number(b.codigo));
		res.json({ data: await nomesDosAvisos(lista), efeitos: codigos.EFEITOS });
	} catch (erro) {
		erroHttp(res, erro, 'Erro ao consultar os códigos de ocorrência.');
	}
};

/** PUT /ocorrencias_entrega/codigos/:codigo { efeito, avisar_vendedor, avisar_usuarios, avisar_grupos }. */
module.exports.gravarCodigo = async function (req, res) {
	try {
		if (!(await pode(req, PERMISSOES.configurar))) return semPermissao(res, 'configurar os códigos de ocorrência', PERMISSOES.configurar);
		const r = await servico.gravarCodigo(req.params.codigo, req.body || {}, req.userId);
		await auditoria.registrar(req, { ...LOG_CODIGO, registroId: r.depois.codigo, acao: 'A', antes: codigoLog(r.antes), depois: codigoLog(r.depois), descricao: r.depois.descricao });
		const [depois] = await nomesDosAvisos([r.depois]);
		res.json({ data: depois, message: 'Código de ocorrência gravado.' });
	} catch (erro) {
		erroHttp(res, erro, 'Erro ao gravar o código de ocorrência.');
	}
};

// ---------------------------------------------------------------- relatórios do desktop

/*
 * GET /ocorrencias_entrega/relatorio?formato=entregas|agrupado — dados dos dois relatórios do desktop
 * (relatorioOcorrenciasEntrega.fr3 e relatorioOcorrenciasAgrupado.fr3), lidos do histórico do rastreio (todas as origens,
 * como o desktop) com as correções do levantamento (D9): LEFT JOIN com marketplace, cliente, transportadora e usuário
 * (nota sem eles não some), data final até 23:59:59 e banco da empresa (sem nome fixo). A série é o número fiscal
 * (series.SERIE, como a grid: 910001/1) — o desktop imprimia o nome da série (910001-NF).
 * Filtros: empresa, transportadora, data_inicial/data_final (data da ocorrência), ultima=S (só a última de cada nota),
 * previsao=S (devolve a previsão), origem (ARQUIVO_OCORREN, SAX_MANUAL...).
 *   entregas (desktop: grupo por nota, "Total de notas"): `notas` [{ ...nota, ocorrencias: [...] }], ordenadas pela
 *     empresa e pelo número, cada uma com as ocorrências dela da mais recente para a mais antiga; total_notas.
 *   agrupado (desktop: grupo por ocorrência, "Total de registros ocorrência" e "Total geral de ocorrências"): `grupos`
 *     [{ ocorrencia, total, notas (quantas notas diferentes), linhas: [...] }], na ordem do código da ocorrência.
 * Nos dois: total (linhas do histórico), total_notas e `pendentes` — quantas ocorrências de arquivo OCOREN do mesmo
 * período/empresa/transportadora ainda estão sem nota (elas não têm rastreio, por isso não entram; o desktop também
 * não as mostra). O PDF avisa com esse número.
 */
module.exports.relatorio = async function (req, res) {
	try {
		if (!(await pode(req, PERMISSOES.relatorios))) return semPermissao(res, 'emitir os relatórios de ocorrências de entrega', PERMISSOES.relatorios);
		const q = req.query;
		const formato = q.formato === 'agrupado' ? 'agrupado' : 'entregas';
		const w = [`h.ID > 0${await filiais.condicao(req, 'nf.FILIAL')}`];
		const wp = [`oe.SITUACAO IN ('N', 'M', 'E')${await filiais.condicao(req, 'oe.FILIAL')}`];
		const repl = {};
		const filtros = [];
		const empresa = parseInt(q.empresa, 10);
		if (empresa > 0) { repl.empresa = empresa; w.push('nf.FILIAL = :empresa'); wp.push('oe.FILIAL = :empresa'); filtros.push(`Empresa: ${empresa}`); } else filtros.push('Empresa: todas as liberadas');
		const di = dataIso(q.data_inicial); const df = dataIso(q.data_final);
		if (di) { repl.di = `${di} 00:00:00`; w.push('h.DATA_HORA_ARQUIVO >= :di'); wp.push('oe.DATA_HORA >= :di'); filtros.push(`De ${di.split('-').reverse().join('/')}`); }
		if (df) { repl.df = `${df} 23:59:59`; w.push('h.DATA_HORA_ARQUIVO <= :df'); wp.push('oe.DATA_HORA <= :df'); filtros.push(`Até ${df.split('-').reverse().join('/')}`); }
		const transp = parseInt(helper.verificarDecodificarPk(String(q.transportadora || '')), 10);
		if (transp > 0) { repl.transp = transp; w.push('nf.TRANSPORTADORA = :transp'); wp.push('oe.TRANSPORTADORA_ID = :transp'); filtros.push(`Transportadora: ${transp}`); }
		const origens = textos(q.origem, ['SAX_MANUAL', 'SAX_AUTOMATICO', 'API', 'INTEGRACAO', 'ARQUIVO_OCORREN', 'ARQUIVO_CONEMB']);
		if (origens.length) { repl.origens = origens; w.push('h.ORIGEM_ACAO IN (:origens)'); filtros.push(`Origem: ${origens.join(', ')}`); }
		if (q.ultima === 'S' || q.ultima === '1') {
			w.push(`h.ID = (SELECT x.ID FROM ${PRI()}.historico_codigo_rastreamento x WHERE x.CODIGO_RASTREAMENTO_ID = h.CODIGO_RASTREAMENTO_ID
				ORDER BY COALESCE(x.DATA_HORA_ARQUIVO, x.DATA_HORA_ACAO) DESC, x.ID DESC LIMIT 1)`);
			filtros.push('Só a última ocorrência de cada nota');
		}
		const limite = 20000;
		const ordem = formato === 'agrupado'
			? 'h.TIPO_ACAO, h.CODIGO_RASTREAMENTO_ID, h.DATA_HORA_ARQUIVO DESC, h.ID DESC'
			: 'nf.FILIAL, nf.NUMERO_NF, nf.CODIGO, h.DATA_HORA_ARQUIVO DESC, h.ID DESC';
		const linhas = await consultar(`SELECT h.ID id, h.TIPO_ACAO ocorrencia, h.DESCRICAO descricao, h.ORIGEM_ACAO origem,
			DATE_FORMAT(h.DATA_HORA_ARQUIVO, '%Y-%m-%d %H:%i:%s') data_hora, DATE_FORMAT(h.DATA_HORA_ACAO, '%Y-%m-%d %H:%i:%s') registrado_em,
			nf.CODIGO nota_id, nf.FILIAL filial, nf.NUMERO_NF numero_nf, TRIM(s.SERIE) serie, DATE_FORMAT(nf.DATA_SAIDA_ENTRADA, '%Y-%m-%d') data_saida,
			nf.PEDIDO pedido, o.VENDEDOR vendedor_id, o.TIPO_PEDIDO tipo_pedido, IF(nf.CLI_FOR = 'C', c.NOME, NULL) cliente_nome,
			fmk.RAZAO_SOCIAL marketplace, ${q.previsao === 'S' ? "IF(o.PREVISAO_ENTREGA < '1900-01-01', NULL, DATE_FORMAT(o.PREVISAO_ENTREGA, '%Y-%m-%d'))" : 'NULL'} previsao,
			nf.TRANSPORTADORA transportadora_id, f.RAZAO_SOCIAL transportadora_nome, f.CNPJ transportadora_cnpj, f.CIDADE transportadora_cidade, f.ESTADO transportadora_uf,
			COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO, '') usuario
			FROM ${PRI()}.historico_codigo_rastreamento h
			JOIN ${PRI()}.codigo_rastreamento ra ON ra.CODIGO = h.CODIGO_RASTREAMENTO_ID
			JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = ra.COD_NF
			LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = nf.PEDIDO AND nf.PEDIDO > 0
			LEFT JOIN ${PRI()}.series s ON s.FILIAL = nf.FILIAL AND s.CODIGO = nf.SERIE
			LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = nf.CODIGO_CLI_FOR AND nf.CLI_FOR = 'C'
			LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = nf.TRANSPORTADORA
			LEFT JOIN ${PUB()}.cad_forn fmk ON fmk.CODIGO = o.MARKETPLACE_INTERMEDIADOR_ID
			LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = h.USUARIO_ID
			WHERE ${w.join(' AND ')}
			ORDER BY ${ordem}
			LIMIT ${limite + 1}`, repl);
		const truncado = linhas.length > limite;
		const dados = linhas.slice(0, limite).map((l) => ({ ...l, cliente_nome: String(l.cliente_nome || '').trim(), transportadora_nome: String(l.transportadora_nome || '').trim(), serie: String(l.serie || '').trim() }));
		// Pendentes de vínculo do mesmo recorte: só existem no arquivo OCOREN (sem nota não há rastreio nem histórico)
		let pendentes = 0;
		if (!origens.length || origens.includes('ARQUIVO_OCORREN')) {
			const [p] = await consultar(`SELECT COUNT(*) total FROM ${PRI()}.ocorrencia_entrega oe WHERE ${wp.join(' AND ')}`, repl);
			pendentes = Number(p && p.total) || 0;
		}
		const chaveNota = (l) => l.nota_id || `${l.filial}|${l.numero_nf}|${l.serie}`;
		const resposta = { formato, filtros, total: dados.length, total_notas: new Set(dados.map(chaveNota)).size, pendentes, truncado };
		if (formato === 'agrupado') {
			const grupos = new Map();
			for (const l of dados) {
				const k = l.ocorrencia || '(sem ocorrência)';
				if (!grupos.has(k)) grupos.set(k, { ocorrencia: k, total: 0, notas: new Set(), linhas: [] });
				const g = grupos.get(k); g.total += 1; g.notas.add(chaveNota(l)); g.linhas.push(l);
			}
			resposta.grupos = [...grupos.values()].map((g) => ({ ...g, notas: g.notas.size }));
		} else {
			const notas = new Map();
			for (const l of dados) {
				const k = chaveNota(l);
				if (!notas.has(k)) {
					notas.set(k, {
						nota_id: l.nota_id, filial: l.filial, numero_nf: l.numero_nf, serie: l.serie, data_saida: l.data_saida, pedido: l.pedido, previsao: l.previsao,
						cliente_nome: l.cliente_nome, marketplace: l.marketplace, transportadora_nome: l.transportadora_nome, transportadora_cnpj: l.transportadora_cnpj,
						transportadora_cidade: l.transportadora_cidade, transportadora_uf: l.transportadora_uf, ocorrencias: [],
					});
				}
				notas.get(k).ocorrencias.push({ id: l.id, ocorrencia: l.ocorrencia, descricao: l.descricao, origem: l.origem, data_hora: l.data_hora, registrado_em: l.registrado_em, usuario: l.usuario });
			}
			resposta.notas = [...notas.values()];
		}
		res.json(resposta);
	} catch (erro) {
		erroHttp(res, erro, 'Erro ao montar o relatório de ocorrências de entrega.');
	}
};

module.exports.PERMISSOES = PERMISSOES;
