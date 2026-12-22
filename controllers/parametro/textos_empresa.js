const EmpresaService = require('../../services/parametro/empresa');
const permissao = require('../../utils/permissao_configuracoes');
const auditoria = require('../../utils/auditoria');
const { inteiro } = require('../../utils/listagem_sql');
const servico = require('../../services/parametro/textos_empresa');

/*
 * Parâmetros e Configurações > Configurações > declaração (099.01), recibo (326.01), termo dos livros fiscais (334.01) e
 * holerite (140.01): o texto de cada empresa.
 *   GET  /textos_empresa/:documento/opcoes    tags, formatos e texto sugerido para o editor
 *   POST /textos_empresa/:documento/previa    { forma, texto } → texto com dados de exemplo
 *   GET  /textos_empresa/:documento/:filial   texto gravado
 *   PUT  /textos_empresa/:documento/:filial   { forma, texto, formulario_razao } (texto vazio = sem texto configurado)
 * Só as empresas liberadas ao usuário. Toda gravação entra no Log de usuário.
 */

const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você.';
const ROTULOS = { texto: 'Texto', formato: 'Formato', formulario_razao: 'Formulário razão' };
const paraLog = (d) => ({ texto: d.texto, formato: d.forma === 'M' ? 'Texto (matricial)' : 'HTML', ...('formulario_razao' in d ? { formulario_razao: d.formulario_razao ? 'S' : 'N' } : {}) });

/** Rota de um documento: confere o documento e a permissão dele e trata os erros. */
const rota = (acao, executar) => async (req, res) => {
	try {
		const { documento } = req.params;
		const def = servico.definicao(documento);
		if (!def) return res.status(404).json({ message: 'Documento não encontrado.' });
		if (!(await permissao.exigir(req, res, def.permissao))) return undefined;
		return await executar(req, res, documento, def);
	} catch (erro) {
		if (erro instanceof servico.ErroTexto) return res.status(erro.status).json({ message: erro.message, erros: erro.erros });
		console.error(`Textos por empresa: erro ao ${acao}:`, erro);
		return res.status(500).json({ message: `Não foi possível ${acao} agora.` });
	}
};

async function filialLiberada(req) {
	const filial = inteiro(req.params.filial);
	return filial && (await EmpresaService.liberada(req, filial)) ? filial : 0;
}

/** GET /textos_empresa/:documento/opcoes */
module.exports.opcoes = rota('abrir a configuração', async (req, res, documento) => res.json(servico.editor(documento)));

/** POST /textos_empresa/:documento/previa */
module.exports.previa = rota('montar a prévia', async (req, res, documento) => res.json(servico.previa(documento, req.body || {})));

/** GET /textos_empresa/:documento/:filial */
module.exports.read = rota('carregar o texto da empresa', async (req, res, documento) => {
	const filial = await filialLiberada(req);
	const dados = filial ? await servico.ler(documento, filial) : null;
	return dados ? res.json(dados) : res.status(404).json({ message: NAO_LIBERADA });
});

/** PUT /textos_empresa/:documento/:filial */
module.exports.update = rota('gravar o texto da empresa', async (req, res, documento, def) => {
	const filial = await filialLiberada(req);
	if (!filial) return res.status(404).json({ message: NAO_LIBERADA });
	const { antes, depois } = await servico.gravar(documento, filial, req.body || {});
	await auditoria.registrar(req, {
		tabela: `empresas_${documento}`, entidade: `Texto da empresa: ${def.nome}`, registroId: filial, acao: 'A', descricao: `Empresa ${filial}`,
		antes: paraLog(antes), depois: paraLog(depois), rotulos: ROTULOS,
	});
	return res.json({ ...depois, message: depois.configurado ? 'Texto gravado.' : 'A empresa ficou sem texto configurado.' });
});
