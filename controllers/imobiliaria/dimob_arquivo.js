const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const arquivo = require('../../services/imobiliaria/dimob_arquivo');
const locacaoFiltros = require('./locacao_filtros');

/*
 * Imobiliária > Imposto de renda > Dimob (arquivo da Receita): só a parte HTTP. Regras e leiaute em
 * services/imobiliaria/dimob_arquivo.js. Permissão: 461.01 (461 - Dimob), a mesma do menu do desktop.
 */

const PERMISSAO = { codigo: '461.01', item: '461 - Dimob', funcao: 'Acessar (461.01)' };
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Imobiliária &gt; Imposto de Renda';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404 };

async function barrar(req, res) {
	if (await helper.verificarPermissao(PERMISSAO.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para gerar o arquivo da Dimob.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${PERMISSAO.item} &gt; Marcar ${PERMISSAO.funcao}</small>`,
		permissao: PERMISSAO.codigo,
	});
}
function responderErro(res, erro, contexto) {
	if (erro instanceof arquivo.ErroArquivo) return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	console.error(`Arquivo da Dimob: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}
const acessoDe = async (req) => ({ filiais: await filiais.permitidas(req) });
const agora = () => {
	const d = new Date();
	const p = (x) => String(x).padStart(2, '0');
	return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** GET /dimob_arquivo/opcoes — empresas liberadas e o ano padrão (ano passado). */
module.exports.opcoes = async function (req, res) {
	try {
		if (await barrar(req, res)) return;
		res.json({ empresas: await locacaoFiltros.empresasLiberadas(req), ano_inicial: new Date().getFullYear() - 1 });
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

/** GET /dimob_arquivo/declarante/:filial — dados do declarante do cadastro da empresa. */
module.exports.declarante = async function (req, res) {
	try {
		if (await barrar(req, res)) return;
		const filial = parseInt(req.params.filial, 10) || 0;
		if (!(await filiais.liberada(req, filial))) return res.status(404).json({ message: 'Empresa não encontrada ou não liberada para você.' });
		const d = await arquivo.declarante(filial);
		if (!d) return res.status(404).json({ message: 'Empresa não encontrada.' });
		res.json(d);
	} catch (erro) {
		responderErro(res, erro, 'carregar os dados do declarante');
	}
};

/** POST /dimob_arquivo/previa — valida e devolve o resumo do arquivo (sem o arquivo). */
module.exports.previa = async function (req, res) {
	try {
		if (await barrar(req, res)) return;
		const p = await arquivo.validar(req.body || {}, await acessoDe(req));
		const r = await arquivo.montar(p);
		res.json({ nome: r.nome, ...r.resumo });
	} catch (erro) {
		responderErro(res, erro, 'montar a prévia do arquivo da Dimob');
	}
};

/** POST /dimob_arquivo/gerar — o arquivo DimobAAAA.txt (ANSI/latin1, CRLF), com o log. */
module.exports.gerar = async function (req, res) {
	try {
		if (await barrar(req, res)) return;
		const p = await arquivo.validar(req.body || {}, await acessoDe(req));
		const r = await arquivo.montar(p);
		const texto = `GEROU ARQUIVO DIMOB, ANO CALENDÁRIO: ${p.ano}, Filial: ${p.filial}, CNPJ: ${p.cnpj}, Retificadora: ${p.retificadora ? `S (recibo ${p.recibo})` : 'N'}, `
			+ `Locações: ${r.resumo.locacoes}, Sem valor: ${r.resumo.sem_valor}`;
		await auditoria.logDesktop(req, '5', texto);
		await auditoria.registrar(req, {
			tabela: 'ordens_irpf', entidade: 'Ordem IRPF', registroId: p.ordem.id, acao: 'A', rotulos: { arquivo_dimob: 'Arquivo da Dimob' },
			descricao: `${p.filial} · ano-calendário ${p.ano}`, antes: { arquivo_dimob: '' },
			depois: { arquivo_dimob: `${agora()}: ${r.nome}, ${r.resumo.locacoes} locação(ões)${p.retificadora ? `, retificadora do recibo ${p.recibo}` : ''}` },
		});
		res.set('Content-Type', 'text/plain; charset=ISO-8859-1');
		res.set('Content-Disposition', `attachment; filename="${r.nome}"`);
		res.set('Access-Control-Expose-Headers', 'Content-Disposition, X-Dimob-Locacoes, X-Dimob-Sem-Valor');
		res.set('X-Dimob-Locacoes', String(r.resumo.locacoes));
		res.set('X-Dimob-Sem-Valor', String(r.resumo.sem_valor));
		res.send(r.conteudo);
	} catch (erro) {
		responderErro(res, erro, 'gerar o arquivo da Dimob');
	}
};

module.exports._interno = { PERMISSAO };
