const helper = require('../../utils/helper.util');
const acoes = require('../financeiro/faturamento_acoes');
const correios = require('../../services/logistica/correios');

/*
 * Etiqueta dos Correios do faturamento (permissão, nota visível ao usuário e resposta). Regras em services/logistica/correios.
 * Tudo exige 433.20 (Sincronizar Dados Correios), a mesma da pré-lista de postagem.
 *   GET  /faturamentos/:id/correios              situação da etiqueta, embalagem e o que falta para gerar
 *   POST /faturamentos/:id/correios              gera a etiqueta (ou devolve a existente; `nova` gera outra)
 *   POST /faturamentos/:id/correios/cobranca     tenta de novo o título do frete do contrato do cliente
 *   GET  /faturamentos/:id/correios/pdf          PDF da etiqueta
 *   GET  /faturamentos/:id/correios/declaracao   declaração de conteúdo (HTML)
 *   POST /correios/etiquetas/pdf                 PDF único de até 50 notas, com a lista das que ficaram de fora
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações MaestriaTech &gt; Marcar Sincronizar Dados Correios (433.20)';

function responderErro(res, contexto, erro) {
	if (erro instanceof correios.ErroEtiqueta) return res.status(erro.status).json({ message: erro.message, ...erro.extra });
	console.error(`Erro em ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}. Abra a etiqueta de novo e confira a situação antes de repetir.` });
}

/** Confere a permissão e a nota e chama `trabalho(codigo)`. */
const daNota = (contexto, trabalho) => async (req, res) => {
	try {
		if (!(await permitido(req, res))) return;
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		if (!codigo || !(await acoes.visivel(req, codigo))) return res.status(404).json({ message: 'Faturamento não encontrado.' });
		await trabalho(codigo, req, res);
	} catch (erro) { responderErro(res, contexto, erro); }
};

async function permitido(req, res) {
	if (await helper.verificarPermissao('433.20', req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para usar a etiqueta dos Correios.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>` });
	return false;
}

const enviarPdf = (res, arquivo, nome) => { res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${nome}"` }); res.send(arquivo); };

module.exports.abrir = daNota('abrir a etiqueta dos Correios', async (codigo, req, res) => res.json(await correios.abrir(codigo)));

module.exports.gerar = daNota('gerar a etiqueta dos Correios', async (codigo, req, res) => {
	const c = req.body || {};
	const r = await correios.gerar(codigo, { nova: c.nova === true, embalagem: c.embalagem || null, peso: c.peso, req });
	res.status(r.criada ? 201 : 200).json({ message: r.criada ? `Etiqueta ${r.etiqueta.codigo} gerada.` : `Esta nota já tem a etiqueta ${r.etiqueta.codigo}.`, ...r });
});

module.exports.cobrar = daNota('gerar o título do frete', async (codigo, req, res) => {
	const r = await correios.cobrar(codigo, { req });
	res.status(201).json({ message: `Título ${r.titulo} do frete gerado no contas a receber.`, ...r });
});

module.exports.pdf = daNota('imprimir a etiqueta dos Correios', async (codigo, req, res) => {
	const { arquivo, nome } = await correios.imprimir(codigo);
	enviarPdf(res, arquivo, nome);
});

module.exports.declaracao = daNota('imprimir a declaração de conteúdo', async (codigo, req, res) => res.json({ html: await correios.declaracao(codigo) }));

module.exports.lote = async (req, res) => {
	try {
		if (!(await permitido(req, res))) return;
		const pedidas = (req.body || {}).notas;
		const codigos = [...new Set((Array.isArray(pedidas) ? pedidas : []).map((c) => Number(helper.verificarDecodificarPk(c)) || 0).filter(Boolean))];
		if (!codigos.length) return res.status(422).json({ message: 'Marque as notas para imprimir as etiquetas.' });
		if (codigos.length > correios.MAX_LOTE) return res.status(422).json({ message: `Marque até ${correios.MAX_LOTE} notas por vez.` });
		const visiveis = new Set((await acoes.visiveis(req, codigos)).map(Number));
		const { arquivo, falhas } = await correios.imprimirLote(codigos.filter((c) => visiveis.has(c)));
		for (const codigo of codigos.filter((c) => !visiveis.has(c))) falhas.push({ codigo, motivo: 'Faturamento não encontrado.' });
		res.json({ pdf: arquivo ? arquivo.toString('base64') : '', impressas: codigos.length - falhas.length, falhas });
	} catch (erro) { responderErro(res, 'imprimir as etiquetas dos Correios', erro); }
};
