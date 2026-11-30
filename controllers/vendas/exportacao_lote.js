const nodemailer = require('nodemailer');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const b = require('../../services/financeiro/baixa/banco');
const faturamentos = require('../financeiro/faturamento_acoes');
const { criarTela } = require('./rota_tela');
const servico = require('../../services/vendas/exportacao_lote');

/*
 * Venda e Faturamento > Faturamento > Exportação em Lote (TForm_ExportarNFe do desktop): só a parte HTTP. Exige a
 * 368.01, como o menu do desktop. Só as empresas liberadas ao usuário e, nos faturamentos, as notas que ele pode ver
 * (033.17 para as de outros vendedores, como o gerenciador). As regras ficam em services/vendas/exportacao_lote.
 *
 *   GET  /exportacao_lote/opcoes     empresas, transações, séries e as listas fixas
 *   GET  /exportacao_lote            documento=notas|cte|mdfe e os filtros (lista até 5.000)
 *   POST /exportacao_lote/exportar   { documento, ids, formato: xml|pdf } → { zip (base64), nome, arquivos, exportados, falhas }
 *                                    marca as notas exportadas (cad_nf.EXPORTADO) e registra o log do desktop
 *   POST /exportacao_lote/email      { documento, ids, formato } → um e-mail por documento ao destinatário
 *   POST /exportacao_lote/planilha   { documento, ids } → linhas da planilha (a tela monta o XLSX)
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 368 - Exportação em Lote';
const tela = criarTela({
	nome: 'Exportação em Lote', caminho: CAMINHO, permissoes: servico.tabelas.PERMISSOES, nomes: { '368.01': 'Acessar' },
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode }), acessar: 'exportar documentos fiscais em lote',
});

async function doUsuario(req) {
	return {
		filiaisEmpresa: await filiais.condicao(req, 'e.FILIAL'),
		visivelNotas: await faturamentos.condicao(req, 'N'),
		empresaLiberada: (filial) => filiais.liberada(req, filial),
	};
}

const corpo = (req) => req.body || {};
const formatoDe = (req) => (corpo(req).formato === 'pdf' ? 'pdf' : 'xml');
const documentoDe = (req) => (Object.prototype.hasOwnProperty.call(servico.tabelas.DOCUMENTOS, corpo(req).documento) ? corpo(req).documento : 'notas');

// Textos do log como os do desktop (ação 5 = informação, 6 = e-mail)
const logExportacao = (d, formato) => (d.documento === 'notas'
	? `EXPORTAÇÃO EM ${formato.toUpperCase()} DO FATURAMENTO (EM LOTE) - Fatur.: ${d.serie_nome || d.serie}-${d.numero}`
	: `EXPORTAÇÃO EM ${formato.toUpperCase()} DO ${d.documento === 'cte' ? 'CTE' : 'MDFE'} (EM LOTE) - Fatur.: ${d.serie_nome || d.serie}-${d.numero}`);

module.exports.opcoes = tela.rota('carregar as opções da exportação', {}, async (req, res) => res.json(await servico.consulta.opcoes(await doUsuario(req))));

module.exports.index = tela.rota('consultar os documentos', {}, async (req, res) => res.json(await servico.consulta.listar(req.query, await doUsuario(req))));

module.exports.exportar = tela.rota('exportar os documentos', {}, async (req, res) => {
	const documento = documentoDe(req);
	const formato = formatoDe(req);
	const r = await servico.exportacao.exportar({ documento, ids: corpo(req).ids, formato }, await doUsuario(req));
	const marcadas = await b.emTransacao(null, (tr) => servico.exportacao.marcarExportadas(r.exportados, tr));
	await tela.logsDesktop(req, r.exportados.map((d) => logExportacao(d, formato)));
	res.json({
		nome: `exportacao-${documento}-${formato}-${new Date().toISOString().slice(0, 10)}.zip`, zip: r.zip.toString('base64'), arquivos: r.arquivos,
		exportados: r.exportados.map((d) => d.id), marcadas, falhas: r.falhas, avisos: r.avisos,
	});
});

const enviarEmail = (transporte, mensagem) => nodemailer.createTransport(transporte).sendMail(mensagem);

module.exports.email = tela.rota('enviar os documentos por e-mail', {}, async (req, res) => {
	const documento = documentoDe(req);
	const r = await servico.exportacao.enviarEmails({ documento, ids: corpo(req).ids, formato: formatoDe(req) }, await doUsuario(req),
		{ smtpDaEmpresa: faturamentos.smtpDaEmpresa, enviar: module.exports._enviar });
	for (const e of r.enviados) await auditoria.logDesktop(req, '6', `ENVIO POR E-MAIL DO XML/PDF DO ${documento === 'notas' ? 'FATURAMENTO' : documento.toUpperCase()} (EM LOTE) - Fatur.: ${e.documento} - Para: ${e.para}`.slice(0, 1000));
	res.json(r);
});
// Envio real; os testes trocam por um servidor falso
module.exports._enviar = enviarEmail;

module.exports.planilha = tela.rota('montar a planilha', {}, async (req, res) => {
	const documento = documentoDe(req);
	const ids = servico.exportacao.idsDaRequisicao(documento, corpo(req).ids, 'xml');
	res.json(await servico.consulta.planilha(documento, ids, await doUsuario(req)));
});
