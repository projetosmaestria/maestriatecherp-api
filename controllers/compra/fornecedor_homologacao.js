const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const homologacao = require('../../services/compras/avaliacao_fornecedor/homologacao');

/*
 * Homologação e documentos do fornecedor (Avaliação de fornecedores, etapa 3; decisão 9 de 13/11/2026).
 *   GET    /fornecedor_homologacao/:fornecedor                          situação, categorias, documentos e pendências (002.01 ou 1029.01)
 *   PUT    /fornecedor_homologacao/:fornecedor                          { situacao E|H|R, criticidade, observacao } (002.03);
 *                                                                       homologar (H) exige os documentos das categorias em dia (422)
 *   POST   /fornecedor_homologacao/:fornecedor/documentos               { documento_id, validade, observacao, arquivo: { nome, tipo, conteudo base64 } } (002.03)
 *   PUT    /fornecedor_homologacao/:fornecedor/documentos/:id           { validade, observacao, arquivo? } (002.03)
 *   DELETE /fornecedor_homologacao/:fornecedor/documentos/:id           (002.03)
 *   GET    /fornecedor_homologacao/:fornecedor/documentos/:id/arquivo   arquivo (?baixar=1) (002.01 ou 1029.01)
 * O arquivo fica nos anexos do fornecedor do desktop (anexos_fornecedor, gravado no banco). Ver services/compras/avaliacao_fornecedor/homologacao.js.
 */

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const PUB = () => `${bancoEmpresa.prefixo()}_publico`;
const consultar = (sql, replacements = {}, transaction = null) => principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => principal.query(sql, { replacements, transaction });

const CAMINHO_FORN = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 002 - Fornecedores';
const PERM = {
	consultar: { codigo: '002.01', nome: 'Consultar', acao: 'consultar a homologação de fornecedores' },
	alterar: { codigo: '002.03', nome: 'Alterar', acao: 'alterar a homologação e os documentos de fornecedores' },
};
async function exigir(req, res, p, alternativa = null) {
	if (await helper.verificarPermissao(p.codigo, req.userId)) return true;
	if (alternativa && await helper.verificarPermissao(alternativa, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_FORN} &gt; Marcar ${p.nome} (${p.codigo})</small>` });
	return false;
}

const fornecedorDaRota = (req) => parseInt(helper.verificarDecodificarPk(req.params.fornecedor), 10) || 0;
const dataIso = (v) => {
	const t = String(v || '').trim().slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(`${t}T12:00:00Z`)) ? t : '';
};
const dataBr = (v) => (v ? String(v).slice(0, 10).split('-').reverse().join('/') : '');

async function fornecedor(codigo, transaction = null) {
	const [f] = await consultar(`SELECT CODIGO codigo, TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome FROM ${PUB()}.cad_forn WHERE CODIGO = :codigo`, { codigo }, transaction);
	return f || null;
}

const ROTULOS_HOMOLOGACAO = { situacao: 'Homologação', criticidade: 'Criticidade', observacao: 'Observação da homologação' };
const ROTULOS_DOCUMENTO = { documento: 'Documento', validade: 'Validade', arquivo: 'Arquivo', observacao: 'Observação' };

module.exports.show = async function (req, res) {
	try {
		if (!await exigir(req, res, PERM.consultar, '1029.01')) return;
		const codigo = fornecedorDaRota(req);
		const f = await fornecedor(codigo);
		if (!f) return res.status(404).json({ message: 'Fornecedor não encontrado.' });
		const h = await homologacao.doFornecedor(codigo);
		res.json({
			fornecedor: { codigo: Number(f.codigo), nome: f.nome, codigo_encoded: helper.verificarCodificarPk(f.codigo) },
			...h,
			situacoes: homologacao.SITUACOES, criticidades: homologacao.CRITICIDADES,
			pode_alterar: await helper.verificarPermissao(PERM.alterar.codigo, req.userId),
		});
	} catch (e) {
		console.error('[fornecedor_homologacao] show:', e);
		res.status(500).json({ message: 'Erro ao consultar a homologação do fornecedor.' });
	}
};

module.exports.update = async function (req, res) {
	try {
		if (!await exigir(req, res, PERM.alterar)) return;
		const codigo = fornecedorDaRota(req);
		const f = await fornecedor(codigo);
		if (!f) return res.status(404).json({ message: 'Fornecedor não encontrado.' });
		const b = req.body || {};
		const situacao = String(b.situacao || '').toUpperCase();
		const criticidade = String(b.criticidade || '').toUpperCase();
		const observacao = String(b.observacao || '').trim();
		const erros = [];
		if (!homologacao.SITUACOES[situacao]) erros.push('Situação: escolha Em homologação, Homologado ou Reprovado.');
		if (criticidade && !homologacao.CRITICIDADES[criticidade]) erros.push('Criticidade inválida.');
		if (observacao.length > 500) erros.push('Observação: até 500 caracteres.');
		if (situacao === 'R' && !observacao) erros.push('Observação: conte o motivo da reprovação.');
		if (!erros.length && situacao === 'H') {
			const atual = await homologacao.doFornecedor(codigo);
			if (atual.pendencias.length) {
				erros.push(`Para homologar, regularize os documentos exigidos nas categorias que o fornecedor atende: ${atual.pendencias.map((p) => `${p.nome} (${p.motivo})`).join('; ')}.`);
			}
		}
		if (erros.length) return res.status(422).json({ message: erros.join('<br>'), erros });
		const [antes] = await consultar(`SELECT SITUACAO situacao, CRITICIDADE criticidade, OBSERVACAO observacao FROM ${PRI()}.fornecedor_homologacao WHERE FORNECEDOR = :codigo`, { codigo });
		const mudouSituacao = !antes || antes.situacao !== situacao;
		await executar(`INSERT INTO ${PRI()}.fornecedor_homologacao (FORNECEDOR, SITUACAO, CRITICIDADE, OBSERVACAO, DATA_SITUACAO, USUARIO_SITUACAO)
			VALUES (:codigo, :situacao, :criticidade, :observacao, NOW(), :usuario)
			ON DUPLICATE KEY UPDATE CRITICIDADE = VALUES(CRITICIDADE), OBSERVACAO = VALUES(OBSERVACAO)${mudouSituacao ? ', SITUACAO = VALUES(SITUACAO), DATA_SITUACAO = NOW(), USUARIO_SITUACAO = VALUES(USUARIO_SITUACAO)' : ''}`,
		{ codigo, situacao, criticidade, observacao, usuario: Number(req.userId) || 0 });
		const texto = (x) => (x ? { situacao: homologacao.SITUACOES[x.situacao] || '', criticidade: homologacao.CRITICIDADES[x.criticidade] || '', observacao: x.observacao || '' } : null);
		await auditoria.registrar(req, {
			tabela: 'fornecedor_homologacao', entidade: 'Homologação do fornecedor', registroId: codigo, acao: antes ? 'A' : 'I',
			antes: texto(antes), depois: texto({ situacao, criticidade, observacao }), rotulos: ROTULOS_HOMOLOGACAO, descricao: f.nome,
		}).catch((e) => console.error('[fornecedor_homologacao] auditoria:', e.message));
		res.json({ message: `Homologação gravada: ${homologacao.SITUACOES[situacao].toLowerCase()}.` });
	} catch (e) {
		console.error('[fornecedor_homologacao] update:', e);
		res.status(500).json({ message: 'Erro ao gravar a homologação. Nada foi gravado.' });
	}
};

/** Confere o arquivo enviado: { nome, tipo, conteudo (base64, com ou sem "data:...;base64,") }. */
function lerArquivo(a, erros) {
	if (!a || typeof a !== 'object' || !a.conteudo) return null;
	const tipo = String(a.tipo || '').toLowerCase();
	const ext = homologacao.TIPOS_ARQUIVO[tipo];
	if (!ext) { erros.push('Arquivo: envie PDF, JPG ou PNG.'); return null; }
	const buffer = Buffer.from(String(a.conteudo).replace(/^data:[^;]+;base64,/, ''), 'base64');
	if (!buffer.length) { erros.push('Arquivo: vazio ou inválido.'); return null; }
	if (buffer.length > homologacao.TAMANHO_MAXIMO) { erros.push('Arquivo: até 5 MB.'); return null; }
	const nome = String(a.nome || `documento${ext.toLowerCase()}`).replace(/[^\p{L}\p{N} ._()-]/gu, '').trim().slice(0, 100) || `documento${ext.toLowerCase()}`;
	return { buffer, ext, nome };
}

async function gravarAnexo(codigo, descricao, arq, transaction) {
	const [id] = await executar(`INSERT INTO ${PRI()}.anexos_fornecedor (LIG_ID_FORNECEDOR, DESCRICAO, TIPO_ARQUIVO, BLOB_ANEXO, DATA_CADASTRO, DATA_ALTERACAO, PATH_ANEXO, NOME_ARQUIVO, TIPO_ARMAZENAMENTO)
		VALUES (:codigo, :descricao, :ext, :conteudo, CURDATE(), CURDATE(), '', :nome, 'BANCO')`,
	{ codigo, descricao: String(descricao).slice(0, 50), ext: arq.ext, conteudo: arq.buffer, nome: arq.nome }, transaction);
	return Number(id);
}

async function apagarAnexo(caminho, codigo, transaction) {
	const s = String(caminho || '');
	if (!s.startsWith(homologacao.PREFIXO_ANEXO)) return;
	const id = parseInt(s.slice(homologacao.PREFIXO_ANEXO.length), 10) || 0;
	if (id) await executar(`DELETE FROM ${PRI()}.anexos_fornecedor WHERE ID_ANEXO = :id AND LIG_ID_FORNECEDOR = :codigo`, { id, codigo }, transaction);
}

async function documentoDaRota(req, codigo, transaction = null) {
	const id = parseInt(req.params.id, 10) || 0;
	const [d] = await consultar(`SELECT d.ID id, d.DOCUMENTO_ID documento_id, a.NOME documento, DATE_FORMAT(d.VALIDADE, '%Y-%m-%d') validade,
			d.NOME_ARQUIVO nome_arquivo, d.CAMINHO_ARQUIVO caminho, d.OBSERVACAO observacao
		FROM ${PRI()}.fornecedor_documento d LEFT JOIN ${PRI()}.fornecedor_avaliacao_documento a ON a.ID = d.DOCUMENTO_ID
		WHERE d.ID = :id AND d.FORNECEDOR = :codigo`, { id, codigo }, transaction);
	return d || null;
}

const textoDoc = (d) => (d ? { documento: d.documento || '', validade: dataBr(d.validade && d.validade > '1900-01-01' ? d.validade : ''), arquivo: d.nome_arquivo || '', observacao: d.observacao || '' } : null);

module.exports.criarDocumento = async function (req, res) {
	try {
		if (!await exigir(req, res, PERM.alterar)) return;
		const codigo = fornecedorDaRota(req);
		const f = await fornecedor(codigo);
		if (!f) return res.status(404).json({ message: 'Fornecedor não encontrado.' });
		const b = req.body || {};
		const erros = [];
		const documentoId = parseInt(b.documento_id, 10) || 0;
		const [tipo] = documentoId ? await consultar(`SELECT ID id, NOME nome, EXIGE_VALIDADE exige_validade, ATIVO ativo FROM ${PRI()}.fornecedor_avaliacao_documento WHERE ID = :id`, { id: documentoId }) : [];
		if (!tipo || tipo.ativo === 'N') erros.push('Documento: escolha um documento ativo da parametrização.');
		const validade = dataIso(b.validade);
		if (b.validade && !validade) erros.push('Validade: data inválida.');
		if (tipo && tipo.exige_validade === 'S' && !validade) erros.push(`Validade: o documento "${tipo.nome}" exige a data de validade.`);
		const observacao = String(b.observacao || '').trim();
		if (observacao.length > 255) erros.push('Observação: até 255 caracteres.');
		const arq = lerArquivo(b.arquivo, erros);
		if (!arq && !erros.some((x) => x.startsWith('Arquivo'))) erros.push('Arquivo: anexe o documento (PDF, JPG ou PNG).');
		if (erros.length) return res.status(422).json({ message: erros.join('<br>'), erros });
		let id = 0;
		await principal.transaction(async (t) => {
			const anexo = await gravarAnexo(codigo, tipo.nome, arq, t);
			[id] = await executar(`INSERT INTO ${PRI()}.fornecedor_documento (FORNECEDOR, DOCUMENTO_ID, VALIDADE, NOME_ARQUIVO, CAMINHO_ARQUIVO, OBSERVACAO, USUARIO, DATA_CADASTRO)
				VALUES (:codigo, :documentoId, :validade, :nome, :caminho, :observacao, :usuario, NOW())`,
			{ codigo, documentoId, validade: validade || null, nome: arq.nome, caminho: `${homologacao.PREFIXO_ANEXO}${anexo}`, observacao, usuario: Number(req.userId) || 0 }, t);
		});
		await auditoria.registrar(req, {
			tabela: 'fornecedor_documento', entidade: 'Documento do fornecedor', registroId: Number(id), acao: 'I',
			depois: textoDoc({ documento: tipo.nome, validade, nome_arquivo: arq.nome, observacao }), rotulos: ROTULOS_DOCUMENTO, descricao: f.nome,
		}).catch((e) => console.error('[fornecedor_homologacao] auditoria:', e.message));
		res.status(201).json({ message: `Documento "${tipo.nome}" anexado.`, id: Number(id) });
	} catch (e) {
		console.error('[fornecedor_homologacao] criar documento:', e);
		res.status(500).json({ message: 'Erro ao anexar o documento. Nada foi gravado.' });
	}
};

module.exports.alterarDocumento = async function (req, res) {
	try {
		if (!await exigir(req, res, PERM.alterar)) return;
		const codigo = fornecedorDaRota(req);
		const f = await fornecedor(codigo);
		if (!f) return res.status(404).json({ message: 'Fornecedor não encontrado.' });
		const antes = await documentoDaRota(req, codigo);
		if (!antes) return res.status(404).json({ message: 'Documento não encontrado.' });
		const b = req.body || {};
		const erros = [];
		const [tipo] = await consultar(`SELECT NOME nome, EXIGE_VALIDADE exige_validade FROM ${PRI()}.fornecedor_avaliacao_documento WHERE ID = :id`, { id: antes.documento_id });
		const validade = dataIso(b.validade);
		if (b.validade && !validade) erros.push('Validade: data inválida.');
		if (tipo && tipo.exige_validade === 'S' && !validade) erros.push(`Validade: o documento "${tipo.nome}" exige a data de validade.`);
		const observacao = String(b.observacao || '').trim();
		if (observacao.length > 255) erros.push('Observação: até 255 caracteres.');
		const arq = lerArquivo(b.arquivo, erros);
		if (erros.length) return res.status(422).json({ message: erros.join('<br>'), erros });
		await principal.transaction(async (t) => {
			let caminho = antes.caminho;
			let nome = antes.nome_arquivo;
			if (arq) {
				await apagarAnexo(antes.caminho, codigo, t);
				caminho = `${homologacao.PREFIXO_ANEXO}${await gravarAnexo(codigo, antes.documento || 'Documento', arq, t)}`;
				nome = arq.nome;
			}
			await executar(`UPDATE ${PRI()}.fornecedor_documento SET VALIDADE = :validade, OBSERVACAO = :observacao, CAMINHO_ARQUIVO = :caminho, NOME_ARQUIVO = :nome
				WHERE ID = :id`, { validade: validade || null, observacao, caminho, nome, id: antes.id }, t);
		});
		await auditoria.registrar(req, {
			tabela: 'fornecedor_documento', entidade: 'Documento do fornecedor', registroId: Number(antes.id), acao: 'A',
			antes: textoDoc(antes), depois: textoDoc({ ...antes, validade, observacao, nome_arquivo: arq ? arq.nome : antes.nome_arquivo }), rotulos: ROTULOS_DOCUMENTO, descricao: f.nome,
		}).catch((e) => console.error('[fornecedor_homologacao] auditoria:', e.message));
		res.json({ message: 'Documento alterado.' });
	} catch (e) {
		console.error('[fornecedor_homologacao] alterar documento:', e);
		res.status(500).json({ message: 'Erro ao alterar o documento. Nada foi gravado.' });
	}
};

module.exports.excluirDocumento = async function (req, res) {
	try {
		if (!await exigir(req, res, PERM.alterar)) return;
		const codigo = fornecedorDaRota(req);
		const f = await fornecedor(codigo);
		if (!f) return res.status(404).json({ message: 'Fornecedor não encontrado.' });
		const antes = await documentoDaRota(req, codigo);
		if (!antes) return res.status(404).json({ message: 'Documento não encontrado.' });
		await principal.transaction(async (t) => {
			await apagarAnexo(antes.caminho, codigo, t);
			await executar(`DELETE FROM ${PRI()}.fornecedor_documento WHERE ID = :id`, { id: antes.id }, t);
		});
		await auditoria.registrar(req, {
			tabela: 'fornecedor_documento', entidade: 'Documento do fornecedor', registroId: Number(antes.id), acao: 'E',
			antes: textoDoc(antes), rotulos: ROTULOS_DOCUMENTO, descricao: f.nome,
		}).catch((e) => console.error('[fornecedor_homologacao] auditoria:', e.message));
		res.json({ message: 'Documento excluído.' });
	} catch (e) {
		console.error('[fornecedor_homologacao] excluir documento:', e);
		res.status(500).json({ message: 'Erro ao excluir o documento. Nada foi excluído.' });
	}
};

const MIME = { '.PDF': 'application/pdf', '.JPEG': 'image/jpeg', '.JPG': 'image/jpeg', '.PNG': 'image/png' };

module.exports.arquivo = async function (req, res) {
	try {
		if (!await exigir(req, res, PERM.consultar, '1029.01')) return;
		const codigo = fornecedorDaRota(req);
		const d = await documentoDaRota(req, codigo);
		if (!d || !String(d.caminho || '').startsWith(homologacao.PREFIXO_ANEXO)) return res.status(404).json({ message: 'Arquivo do documento não encontrado.' });
		const id = parseInt(String(d.caminho).slice(homologacao.PREFIXO_ANEXO.length), 10) || 0;
		const [a] = await consultar(`SELECT TIPO_ARQUIVO tipo, BLOB_ANEXO conteudo FROM ${PRI()}.anexos_fornecedor WHERE ID_ANEXO = :id AND LIG_ID_FORNECEDOR = :codigo`, { id, codigo });
		if (!a || !a.conteudo) return res.status(404).json({ message: 'Arquivo do documento não encontrado (pode ter sido apagado nos anexos do fornecedor no MaestriaTech desktop).' });
		const nome = (d.nome_arquivo || `documento${String(a.tipo || '').toLowerCase()}`).replace(/"/g, '');
		res.setHeader('Content-Type', MIME[String(a.tipo || '').toUpperCase()] || 'application/octet-stream');
		res.setHeader('Content-Disposition', `${req.query.baixar ? 'attachment' : 'inline'}; filename="${encodeURIComponent(nome)}"`);
		res.send(Buffer.isBuffer(a.conteudo) ? a.conteudo : Buffer.from(a.conteudo));
	} catch (e) {
		console.error('[fornecedor_homologacao] arquivo:', e);
		res.status(500).json({ message: 'Erro ao abrir o arquivo do documento.' });
	}
};
