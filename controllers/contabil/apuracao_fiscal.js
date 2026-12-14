const helper = require('../../utils/helper.util');
const apuracao = require('../../services/contabil/apuracao_fiscal');
const pisCofins = require('../../services/contabil/apuracao_pis_cofins');

/*
 * Contábil e Escrita > Relatórios gerenciais > Apuração do ICMS, Apuração do NCM e Apuração do PIS/PASEP e da COFINS:
 * só a parte HTTP. O cálculo fica em services/contabil/apuracao_fiscal.js e services/contabil/apuracao_pis_cofins.js.
 *
 * Permissões: Apuração do ICMS = 313.01 (Apuração de ICMS > Acessar, item que o desktop já tinha no catálogo); Apuração
 * do NCM = 1050.01 (código do SAX Web, scripts_banco/script_apuracao_ncm_permissoes.sql). O desktop não conferia
 * permissão nenhuma nesses relatórios; no SAX Web cada um segue a sua, nos dois lados. Apuração do PIS/PASEP e da COFINS
 * = 1051.01 (scripts_banco/script_apuracao_pis_cofins_permissoes.sql).
 */

const RAIZ = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Relatórios';
const PERMISSOES = {
	icms: { codigo: '313.01', caminho: `${RAIZ} &gt; 313 - Apuração de ICMS &gt; Marcar Acessar (313.01)`, acao: 'emitir a apuração do ICMS' },
	ncm: { codigo: '1050.01', caminho: `${RAIZ} &gt; 1050 - Apuração por NCM &gt; Marcar Acessar (1050.01)`, acao: 'emitir a apuração por NCM' },
	pis_cofins: { codigo: '1051.01', caminho: `${RAIZ} &gt; 1051 - Apuração de PIS/COFINS &gt; Marcar Acessar (1051.01)`, acao: 'emitir a apuração do PIS/PASEP e da COFINS' },
};

async function barrarSemPermissao(req, res, qual) {
	const p = PERMISSOES[qual];
	if (await helper.verificarPermissao(p.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho}</small>`,
		permissao: p.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof apuracao.ErroApuracao) {
		return res.status(422).json({ message: erro.message, erros: erro.erros });
	}
	console.error(`Apuração fiscal: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

function rota(qual, contexto, executar) {
	return async function (req, res) {
		try {
			if (await barrarSemPermissao(req, res, qual)) return;
			res.json(await executar(req, req.query));
		} catch (erro) {
			responderErro(res, erro, contexto);
		}
	};
}

/** GET /contabil_apuracao_icms/opcoes */
module.exports.icmsOpcoes = rota('icms', 'carregar as opções da apuração do ICMS', (req) => apuracao.opcoes(req));
/** GET /contabil_apuracao_icms (filial, competencia AAAA-MM, livro) */
module.exports.icms = rota('icms', 'calcular a apuração do ICMS', apuracao.consultarIcms);
/** GET /contabil_apuracao_icms/notas (filial, competencia, cfop, offset, limit) */
module.exports.icmsNotas = rota('icms', 'listar as notas do CFOP', apuracao.notasIcms);

/** GET /contabil_apuracao_ncm/opcoes */
module.exports.ncmOpcoes = rota('ncm', 'carregar as opções da apuração por NCM', (req) => apuracao.opcoes(req));
/** GET /contabil_apuracao_ncm (filial, inicio, fim, tipo A|E|S, texto, ordem) */
module.exports.ncm = rota('ncm', 'calcular a apuração por NCM', apuracao.consultarNcm);
/** GET /contabil_apuracao_ncm/notas (filial, inicio, fim, tipo, ncm, cfop, offset, limit) */
module.exports.ncmNotas = rota('ncm', 'listar as notas do NCM', apuracao.notasNcm);

/** GET /contabil_apuracao_pis_cofins/opcoes */
module.exports.pisCofinsOpcoes = rota('pis_cofins', 'carregar as opções da apuração do PIS/PASEP e da COFINS', (req) => pisCofins.opcoes(req));
/** GET /contabil_apuracao_pis_cofins (filial, inicio, fim, tipo S|E, agrupar cst|cfop, transacoes, series) */
module.exports.pisCofins = rota('pis_cofins', 'calcular a apuração do PIS/PASEP e da COFINS', pisCofins.consultar);
/** GET /contabil_apuracao_pis_cofins/itens (mesmos filtros + grupo, offset, limit) */
module.exports.pisCofinsItens = rota('pis_cofins', 'listar os itens da apuração do PIS/PASEP e da COFINS', pisCofins.itens);
