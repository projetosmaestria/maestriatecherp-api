const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const { QueryTypes } = require('sequelize');
const RedeGrupo = require('../../models/geral/rede_grupo');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosRede = require('./rede_grupo_filtros');
const { tipoImagem } = require('../compra/produto_fotos');

// Cadastros > Colaboradores > Configurar Permissões > Cadastros > Clientes > 351 - Redes/Grupos
const PERMISSAO_NOVO = '351.02';
const PERMISSAO_ALTERAR = '351.03';
const PERMISSAO_EXCLUIR = '351.04';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Clientes &gt; 351 - Redes/Grupos';

const PRINCIPAL = bancoEmpresa.banco('principal');
const ORDENACOES = { codigo: 'codigo', nome: 'nome', email: 'email', ativo: 'ativo', data_cadastro: 'data_cadastro', qtd_clientes: Sequelize.literal('qtd_clientes') };
// Cadastros que usam a rede (sem chave estrangeira: o desktop grava 0 para "sem rede")
const QTD_CLIENTES = Sequelize.literal('(SELECT COUNT(*) FROM cad_clie c WHERE c.REDE_GRUPO = redes_grupos.CODIGO)');
const CENTRO_CUSTO_NOME = () => Sequelize.literal(`(SELECT cc.NOME FROM ${PRINCIPAL}.centro_custo cc WHERE cc.CODIGO = redes_grupos.CENTRO_CUSTO_ID)`);
// Cores da marca (script_redes_cores.sql) fora do model: lidas e gravadas só quando as colunas existem
const CORES = [[Sequelize.literal('redes_grupos.COR_FUNDO'), 'cor_fundo'], [Sequelize.literal('redes_grupos.COR_TEXTO'), 'cor_texto']];
// Logo / imagem (script_redes_logo.sql): a listagem e o formulário recebem só tem_logo (S/N) e logo_versao, nunca o binário
const LOGO = () => [[Sequelize.literal(filtrosRede.TEM_LOGO_SQL()), 'tem_logo'], [Sequelize.literal(filtrosRede.LOGO_VERSAO_SQL()), 'logo_versao']];
const EXTRAS = async () => [
	[QTD_CLIENTES, 'qtd_clientes'], [CENTRO_CUSTO_NOME(), 'centro_custo_nome'],
	...((await filtrosRede.temCores()) ? CORES : []), ...((await filtrosRede.temLogo()) ? LOGO() : []),
];

const LOG = {
	tabela: 'redes_grupos',
	entidade: 'Rede/grupo',
	rotulos: { nome: 'Nome', email: 'E-mail', ativo: 'Situação', centro_custo_id: 'Centro de custo', cor_fundo: 'Cor de fundo', cor_texto: 'Cor da letra' },
	ignorar: ['qtd_clientes', 'centro_custo_nome', 'data_cadastro', 'tem_logo', 'logo_versao'],
};
// Logo / imagem: até 1 MB (a tela reduz a imagem antes de enviar), conferida pelos bytes; SVG não é aceito
const LOGO_LIMITE = 1024 * 1024;
const LOGO_FORMATOS = { 'image/jpeg': 'JPG', 'image/png': 'PNG', 'image/webp': 'WebP', 'image/gif': 'GIF' };
const LOG_LOGO = { tabela: 'redes_grupos', entidade: 'Rede/grupo', rotulos: { logo: 'Logo / imagem' } };

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} redes/grupos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

async function paraLog(rede) {
	const r = { ...rede.get({ plain: true }) };
	r.ativo = r.ativo === 'N' ? 'Inativa' : 'Ativa';
	if (r.centro_custo_id) {
		const [cc] = await publico.query(`SELECT NOME nome FROM ${PRINCIPAL}.centro_custo WHERE CODIGO = :c`, { replacements: { c: r.centro_custo_id }, type: QueryTypes.SELECT });
		r.centro_custo_id = `${r.centro_custo_id}${cc ? ` - ${cc.nome}` : ''}`;
	} else {
		r.centro_custo_id = '';
	}
	if (await filtrosRede.temCores()) {
		const [cores] = await publico.query('SELECT COR_FUNDO cor_fundo, COR_TEXTO cor_texto FROM redes_grupos WHERE CODIGO = :c', { replacements: { c: rede.getDataValue('codigo') }, type: QueryTypes.SELECT });
		r.cor_fundo = (cores && cores.cor_fundo) || '';
		r.cor_texto = (cores && cores.cor_texto) || '';
	}
	return r;
}

/** Grava as cores da marca (null = padrão da planilha). */
async function gravarCores(codigo, cores) {
	if (!cores) return;
	await publico.query('UPDATE redes_grupos SET COR_FUNDO = :fundo, COR_TEXTO = :texto WHERE CODIGO = :codigo', { replacements: { ...cores, codigo }, type: QueryTypes.UPDATE });
}

async function montarDados(body, codigoAtual = null) {
	const nome = String(body.nome || '').trim();
	const email = String(body.email || '').trim().toLowerCase();
	const centro = Number(body.centro_custo_id) || null;
	const problemas = [];

	if (!nome) problemas.push('Informe o nome');
	else if (nome.length > 100) problemas.push('O nome deve ter até 100 caracteres');
	else {
		const where = { nome };
		if (codigoAtual) where.codigo = { [Op.ne]: codigoAtual };
		if (await RedeGrupo.count({ where })) problemas.push('Já existe uma rede/grupo com este nome');
	}
	if (email.length > 100) problemas.push('O e-mail deve ter até 100 caracteres');
	else if (email && !/^\S+@\S+\.\S+$/.test(email.split(/[;,]/)[0].trim())) problemas.push('E-mail inválido');

	// Centro de custo: precisa existir e só pode estar em uma rede (índice único no banco)
	if (centro) {
		const [cc] = await publico.query(`SELECT CODIGO codigo FROM ${PRINCIPAL}.centro_custo WHERE CODIGO = :c`, { replacements: { c: centro }, type: QueryTypes.SELECT });
		if (!cc) problemas.push('Centro de custo não encontrado');
		else {
			const where = { centro_custo_id: centro };
			if (codigoAtual) where.codigo = { [Op.ne]: codigoAtual };
			const outra = await RedeGrupo.findOne({ where, attributes: ['codigo', 'nome'] });
			if (outra) problemas.push(`O centro de custo já está vinculado à rede ${outra.codigo} (${outra.nome})`);
		}
	}

	// Cores da marca (#RRGGBB): só quando a tela envia (quem não manda as cores não as apaga)
	let cores = null;
	if (('cor_fundo' in body || 'cor_texto' in body) && await filtrosRede.temCores()) {
		cores = { fundo: filtrosRede.normalizarCor(body.cor_fundo), texto: filtrosRede.normalizarCor(body.cor_texto) };
		if (cores.fundo === undefined) problemas.push('Cor de fundo inválida: use o formato #RRGGBB (ex.: #BFBFBF)');
		if (cores.texto === undefined) problemas.push('Cor da letra inválida: use o formato #RRGGBB (ex.: #000000)');
	}

	return { dados: { nome, email, centro_custo_id: centro, ativo: body.ativo === 'N' ? 'N' : 'S' }, cores, problemas };
}

/** GET /rede_grupo/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosRede.catalogo(req, res);

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = [];

		const texto = String(q.texto || '').trim();
		if (texto) {
			const busca = [{ nome: { [Op.like]: `%${texto}%` } }, { email: { [Op.like]: `%${texto}%` } }];
			if (/^\d+$/.test(texto)) busca.push({ codigo: Number(helper.verificarDecodificarPk(texto)) });
			where.push({ [Op.or]: busca });
		}
		if (['S', 'N'].includes(q.ativo)) where.push({ ativo: q.ativo });
		if (q.data_inicial) where.push({ data_cadastro: { [Op.gte]: q.data_inicial } });
		if (q.data_final) where.push({ data_cadastro: { [Op.lte]: q.data_final } });

		// Filtro avançado (JSON, catálogo em ./rede_grupo_filtros.js; sem os campos de colunas que a base não tem)
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, await filtrosRede.camposDisponiveis(), { permitido: await filtrosRede.permitido(req) });
				if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => RedeGrupo.sequelize.escape(v))) });
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		if (q.somente_total === '1') return res.json({ total: await RedeGrupo.count({ where: { [Op.and]: where } }) });
		// Colunas escolhidas na grid que não são atributos do cadastro (devolvidas como col_<chave>)
		const catalogo = await filtrosRede.colunasDisponiveis();
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];

		let order = [['nome', 'ASC']];
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ['cor_fundo', 'cor_texto'].includes(pedida.campo) && await filtrosRede.temCores()) {
				order = [[Sequelize.literal(pedida.campo === 'cor_fundo' ? 'redes_grupos.COR_FUNDO' : 'redes_grupos.COR_TEXTO'), direcao], ['codigo', 'ASC']];
			} else if (pedida && ORDENACOES[pedida.campo]) {
				order = [[ORDENACOES[pedida.campo], direcao], ['codigo', 'ASC']];
			} else if (pedida && extras.includes(pedida.campo)) {
				order = [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['codigo', 'ASC']];
			}
		} catch (e) { /* ordem inválida: usa a padrão */ }

		const condicao = { where: { [Op.and]: where }, order, attributes: { include: [...(await EXTRAS()), ...extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`])] } };
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			condicao.limit = limit;
			condicao.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}

		const total = await RedeGrupo.count({ where: condicao.where });
		res.json({ total, data: await RedeGrupo.findAll(condicao) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.read = async function (req, res) {
	try {
		const rede = await RedeGrupo.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) }, attributes: { include: await EXTRAS() } });
		if (!rede) return res.status(404).json({ message: 'Rede/grupo não encontrado.' });
		res.json(rede);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (351.02)');
	try {
		const { dados, cores, problemas } = await montarDados(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		dados.data_cadastro = hoje();
		const rede = await RedeGrupo.create(dados);
		await gravarCores(rede.getDataValue('codigo'), cores);
		await auditoria.registrar(req, { ...LOG, registroId: rede.get('codigo'), acao: 'I', depois: await paraLog(rede), descricao: rede.nome });
		res.json(rede);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (351.03)');
	const id = req.params.id;
	try {
		const codigo = helper.verificarDecodificarPk(id);
		const rede = await RedeGrupo.findOne({ where: { codigo } });
		if (!rede) return res.status(404).json({ message: `Rede/grupo ${id} não encontrado.` });

		const { dados, cores, problemas } = await montarDados(req.body || {}, codigo);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const antes = await paraLog(rede);
		await rede.update(dados);
		await gravarCores(codigo, cores);
		await auditoria.registrar(req, { ...LOG, registroId: rede.get('codigo'), acao: 'A', antes, depois: await paraLog(rede), descricao: rede.nome });
		res.json(rede);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (351.04)');
	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)) || 0);
	try {
		// Rede usada em clientes, prospects ou fornecedores não pode ser excluída: o caminho é inativar
		const emUso = await publico.query(
			`SELECT r.CODIGO codigo,
			        (SELECT COUNT(*) FROM cad_clie c WHERE c.REDE_GRUPO = r.CODIGO) clientes,
			        (SELECT COUNT(*) FROM cad_clie_prospect p WHERE p.REDE_GRUPO = r.CODIGO) prospects,
			        (SELECT COUNT(*) FROM cad_forn f WHERE f.REDE_GRUPO = r.CODIGO) fornecedores
			   FROM redes_grupos r WHERE r.CODIGO IN (:codigos)
			 HAVING clientes > 0 OR prospects > 0 OR fornecedores > 0`,
			{ replacements: { codigos }, type: QueryTypes.SELECT }
		);
		if (emUso.length) {
			return res.status(409).json({
				message: `Rede/grupo em uso não pode ser excluído; inative o cadastro. ${emUso.map((r) => `Rede ${r.codigo}: ${r.clientes} cliente(s), ${r.prospects} prospect(s), ${r.fornecedores} fornecedor(es)`).join('; ')}`
			});
		}

		const excluidas = await RedeGrupo.findAll({ where: { codigo: { [Op.in]: codigos } } });
		if (!excluidas.length) return res.status(404).json({ message: `Rede(s)/grupo(s) ${id} não encontrado(s).` });
		const logs = [];
		for (const rede of excluidas) logs.push({ codigo: rede.get('codigo'), antes: await paraLog(rede), nome: rede.nome });
		await RedeGrupo.destroy({ where: { codigo: { [Op.in]: codigos } } });
		for (const l of logs) await auditoria.registrar(req, { ...LOG, registroId: l.codigo, acao: 'E', antes: l.antes, descricao: l.nome });
		res.json({ message: `${excluidas.length} rede(s)/grupo(s) removido(s).` });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/* ------------------------------------------------------------------------------------------------------------------
 * Logo / imagem da rede (script_redes_logo.sql): LOGO (MEDIUMBLOB), LOGO_TIPO (mime) e LOGO_ALTERADA_EM (versão/cache).
 * Gravada no banco porque uma instalação atende várias empresas e o servidor da API não enxerga a pasta do desktop.
 * Base sem as colunas: GET responde 204 (sem logo) e PUT/DELETE respondem 422 com a orientação.
 * ------------------------------------------------------------------------------------------------------------------ */

const SEM_COLUNAS_LOGO = 'A logo das redes/grupos ainda não está disponível nesta base: peça ao suporte para aplicar a atualização do banco de dados (script_redes_logo.sql).';
const tamanhoTexto = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
/** Descrição da imagem para o histórico (nunca o binário): "PNG, 35 KB". */
const descreverLogo = (tipo, bytes) => `${LOGO_FORMATOS[tipo] || tipo || 'imagem'}, ${tamanhoTexto(bytes)}`;

/** Situação da logo de uma rede, sem o binário: { existe, codigo, nome, data_cadastro, tipo, bytes, versao } ou null. */
async function situacaoLogo(codigo) {
	const [r] = await publico.query(
		`SELECT CODIGO codigo, NOME nome, DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d') data_cadastro, LOGO_TIPO tipo,
		        IF(LOGO IS NULL, 0, LENGTH(LOGO)) bytes, ${filtrosRede.LOGO_VERSAO_SQL('redes_grupos')} versao
		   FROM redes_grupos WHERE CODIGO = :codigo`,
		{ replacements: { codigo }, type: QueryTypes.SELECT }
	);
	return r ? { ...r, bytes: Number(r.bytes) || 0, existe: Number(r.bytes) > 0 } : null;
}

/**
 * Alterar a logo pede a função Alterar (351.03). Quem só tem Novo (351.02) pode incluir a logo da rede que acabou de
 * cadastrar (cadastro de hoje, ainda sem logo): na inclusão a tela envia a imagem logo depois de gravar a rede.
 */
async function podeAlterarLogo(req, situacao, incluindo) {
	if (await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return true;
	return incluindo && !situacao.existe && situacao.data_cadastro === hoje() && await helper.verificarPermissao(PERMISSAO_NOVO, req.userId);
}

/** Imagem enviada em base64 (com ou sem o prefixo data:...;base64,) -> { buffer, tipo } ou { problema }. */
function lerImagem(body) {
	const texto = String((body && (body.imagem ?? body.logo)) || '').trim();
	if (!texto) return { problema: 'Escolha a imagem da logo.' };
	const prefixo = /^data:([^;,]*)(;base64)?,/i.exec(texto);
	if (prefixo && /svg/i.test(prefixo[1])) return { problema: 'Imagem SVG não é aceita, por segurança. Envie a logo em JPG, PNG, WebP ou GIF.' };
	const base64 = (prefixo ? texto.slice(prefixo[0].length) : texto).replace(/\s/g, '');
	// Confere o tamanho antes de decodificar (base64 ocupa 4/3 do arquivo)
	if (base64.length > Math.ceil(LOGO_LIMITE / 3) * 4 + 4) return { problema: `A imagem deve ter até 1 MB (enviada: ${tamanhoTexto(Math.floor(base64.length * 3 / 4))}). Reduza a imagem e envie de novo.` };
	if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return { problema: 'Imagem inválida: envie um arquivo JPG, PNG, WebP ou GIF.' };
	const buffer = Buffer.from(base64, 'base64');
	if (buffer.length > LOGO_LIMITE) return { problema: `A imagem deve ter até 1 MB (enviada: ${tamanhoTexto(buffer.length)}). Reduza a imagem e envie de novo.` };
	const tipo = tipoImagem(buffer);
	if (!tipo || !LOGO_FORMATOS[tipo]) {
		const inicio = buffer.slice(0, 256).toString('latin1').trim().toLowerCase();
		const svg = inicio.startsWith('<svg') || (inicio.startsWith('<?xml') && inicio.includes('<svg'));
		return { problema: svg ? 'Imagem SVG não é aceita, por segurança. Envie a logo em JPG, PNG, WebP ou GIF.' : 'Formato não aceito: envie a logo em JPG, PNG, WebP ou GIF.' };
	}
	return { buffer, tipo };
}

/** GET /rede_grupo/:id/logo — a imagem (binária) com o Content-Type; 204 sem logo; ETag/Last-Modified pela versão. */
module.exports.logo = async function (req, res) {
	try {
		if (!(await filtrosRede.temLogo())) return res.status(204).end();
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const [r] = await publico.query(
			`SELECT LOGO logo, LOGO_TIPO tipo, ${filtrosRede.LOGO_VERSAO_SQL('redes_grupos')} versao, UNIX_TIMESTAMP(LOGO_ALTERADA_EM) alterada
			   FROM redes_grupos WHERE CODIGO = :codigo`,
			{ replacements: { codigo }, type: QueryTypes.SELECT }
		);
		if (!r) return res.status(404).json({ message: 'Rede/grupo não encontrado.' });
		const buffer = r.logo ? (Buffer.isBuffer(r.logo) ? r.logo : Buffer.from(r.logo)) : null;
		if (!buffer || !buffer.length) return res.status(204).end();
		const tipo = tipoImagem(buffer) || r.tipo || 'application/octet-stream';
		const etag = `"rg${codigo}-${r.versao || '0'}"`;
		res.set('ETag', etag);
		if (r.alterada) res.set('Last-Modified', new Date(Number(r.alterada) * 1000).toUTCString());
		// Com a versão na URL (?v=) a imagem não muda: cache longo; sem ela, o navegador confere a cada uso
		res.set('Cache-Control', req.query && req.query.v ? 'private, max-age=31536000' : 'private, no-cache');
		res.set('X-Content-Type-Options', 'nosniff');
		if (req.headers && req.headers['if-none-match'] === etag) return res.status(304).end();
		res.type(tipo).send(buffer);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/** PUT /rede_grupo/:id/logo — { imagem: base64 } (JPG, PNG, WebP ou GIF, até 1 MB). */
module.exports.logoGravar = async function (req, res) {
	try {
		if (!(await filtrosRede.temLogo())) return res.status(422).json({ message: SEM_COLUNAS_LOGO });
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const atual = await situacaoLogo(codigo);
		if (!atual) return res.status(404).json({ message: `Rede/grupo ${req.params.id} não encontrado.` });
		if (!(await podeAlterarLogo(req, atual, true))) return semPermissao(res, 'alterar a logo de', 'Alterar (351.03)');

		const { buffer, tipo, problema } = lerImagem(req.body);
		if (problema) return res.status(422).json({ message: problema, erros: [problema] });

		await publico.query('UPDATE redes_grupos SET LOGO = :logo, LOGO_TIPO = :tipo, LOGO_ALTERADA_EM = NOW() WHERE CODIGO = :codigo',
			{ replacements: { logo: buffer, tipo, codigo }, type: QueryTypes.UPDATE });
		const depois = await situacaoLogo(codigo);
		await auditoria.registrar(req, {
			...LOG_LOGO, registroId: helper.verificarCodificarPk(codigo), acao: 'A', descricao: atual.nome,
			antes: { logo: atual.existe ? `imagem anterior (${descreverLogo(atual.tipo, atual.bytes)})` : '' },
			depois: { logo: `${atual.existe ? 'trocada' : 'incluída'} (${descreverLogo(tipo, buffer.length)})` },
		});
		res.json({ codigo: helper.verificarCodificarPk(codigo), tem_logo: 'S', logo_versao: depois ? depois.versao : null, logo_tipo: tipo, logo_bytes: buffer.length });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/** DELETE /rede_grupo/:id/logo — remove a logo (Alterar 351.03). */
module.exports.logoRemover = async function (req, res) {
	try {
		if (!(await filtrosRede.temLogo())) return res.status(422).json({ message: SEM_COLUNAS_LOGO });
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const atual = await situacaoLogo(codigo);
		if (!atual) return res.status(404).json({ message: `Rede/grupo ${req.params.id} não encontrado.` });
		if (!(await podeAlterarLogo(req, atual, false))) return semPermissao(res, 'alterar a logo de', 'Alterar (351.03)');
		if (atual.existe) {
			await publico.query('UPDATE redes_grupos SET LOGO = NULL, LOGO_TIPO = NULL, LOGO_ALTERADA_EM = NOW() WHERE CODIGO = :codigo',
				{ replacements: { codigo }, type: QueryTypes.UPDATE });
			await auditoria.registrar(req, {
				...LOG_LOGO, registroId: helper.verificarCodificarPk(codigo), acao: 'A', descricao: atual.nome,
				antes: { logo: `imagem (${descreverLogo(atual.tipo, atual.bytes)})` },
				depois: { logo: 'removida' },
			});
		}
		res.json({ codigo: helper.verificarCodificarPk(codigo), tem_logo: 'N', logo_versao: null });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
