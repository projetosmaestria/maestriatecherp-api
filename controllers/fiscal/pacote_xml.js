const fs = require('fs');
const { pipeline } = require('stream/promises');
const filiais = require('../../utils/filiais_usuario');
const faturamentos = require('../financeiro/faturamento_acoes');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const { criarTela } = require('../vendas/rota_tela');
const pacote = require('../../services/fiscal/pacote_xml');
const envio = require('../../services/fiscal/pacote_xml/envio');

/*
 * Pacote mensal de XML (Contábil > Tela Inicial e Exportação em Lote): só a parte HTTP. Exige a 368.01, a mesma da Exportação
 * em Lote. Só as empresas liberadas ao usuário e as notas que ele pode ver.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 368 - Exportação em Lote';
const tela = criarTela({
	nome: 'Pacote de XML', caminho: CAMINHO, permissoes: { acessar: '368.01' }, nomes: { '368.01': 'Acessar' },
	usuarioDaTela: async (codigo) => ({ codigo: Number(codigo) || 0 }), acessar: 'baixar o pacote de XML',
});

/** Empresa pedida, se liberada ao usuário (404 quando não é). */
async function empresaDe(req, valor) {
	const filial = Number(valor);
	if (!Number.isInteger(filial) || filial <= 0) throw new ErroBaixa(422, 'Informe a empresa.');
	if (!(await filiais.liberada(req, filial))) throw new ErroBaixa(404, 'Empresa não encontrada.');
	return filial;
}

const comErro = (rotina) => async (req, res) => {
	try { await rotina(req, res); } catch (e) {
		throw e instanceof pacote.regras.ErroPacote ? new ErroBaixa(e.status, e.message) : e;
	}
};

module.exports.situacao = tela.rota('consultar o pacote de XML', {}, comErro(async (req, res) => {
	res.json(await envio.situacao(await empresaDe(req, req.query.filial)));
}));

module.exports.gerar = tela.rota('gerar o pacote de XML', {}, comErro(async (req, res) => {
	const corpo = req.body || {};
	const filial = await empresaDe(req, corpo.filial);
	const visivelNotas = await faturamentos.condicao(req, 'N');
	const completa = visivelNotas === await filiais.condicao(req, 'N.FILIAL');
	const recebidas = corpo.recebidas === true || corpo.recebidas === 'S';
	const p = await pacote.montar({ filial, mes: corpo.mes, recebidas }, { visivelNotas, completa });
	try {
		await tela.logsDesktop(req, [`EXPORTAÇÃO DO PACOTE MENSAL DE XML - Empresa: ${filial} - Mês: ${pacote.regras.mesBr(p.mes)} - ${p.resumo.no_pacote} documento(s)${recebidas ? ', com os recebidos' : ''}`]);
		res.set({
			'Content-Type': 'application/zip', 'Content-Length': p.tamanho, 'Content-Disposition': `attachment; filename="${p.nome}"`,
			'X-Pacote-Resumo': encodeURIComponent(JSON.stringify({ nome: p.nome, texto: pacote.regras.descreverResumo(p.resumo), documentos: p.resumo.no_pacote, faltantes: p.resumo.faltantes, parcial: p.resumo.parcial })),
		});
		await pipeline(fs.createReadStream(p.caminho), res);
	} catch (e) {
		// Conexão fechada no meio do download: não há mais a quem responder
		if (!res.headersSent) throw e;
		console.error('Pacote de XML: envio do arquivo interrompido:', e.message);
	} finally {
		p.descartar();
	}
}));
