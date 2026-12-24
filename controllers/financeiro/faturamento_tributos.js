const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { carregar } = require('./faturamento_alteracoes')._interno;
const { PERMISSOES } = require('./faturamento_documentos');
const tributos = require('../../services/financeiro/tributos_nota');
const espelhoFiscal = require('../../services/contabil/espelho_fiscal');
const { PERMISSAO: PERMISSAO_ESPELHO } = require('../contabil/espelho_fiscal');

/*
 * Gerenciador de faturamentos > Alterar tributos (033.19; services/financeiro/tributos_nota):
 *   GET  /faturamentos/:id/tributos/edicao       a nota para a tela (campos liberados, itens, totais)
 *   POST /faturamentos/:id/tributos/calcular     valores dos itens com o que foi digitado (não grava)
 *   POST /faturamentos/:id/tributos/recalcular   nota inteira pelas regras: compara; com gravar, regrava
 *   PUT  /faturamentos/:id/tributos              grava os itens (ou os totais da nota de complemento); com simular, só o antes e depois
 * As mesmas quatro em /faturamentos/:id/espelho/tributos, para a cópia da nota no espelho fiscal (033.35): sem parcelas,
 * recalcular gravando exige também a 382.04, como no Contábil, e com o SPED Fiscal do mês já gerado responde 409
 * (sped_gerado) até vir confirmar_sped.
 * Nota fora da visibilidade do usuário responde 404. Título impedindo as parcelas ou nota alterada por outra pessoa: 409.
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 033 - Gerenciador de faturamentos';

async function negado(req, res, p, acao, caminho) {
	if (await helper.verificarPermissao(p.codigo, req.userId)) return false;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho}</small>`, permissao: p.codigo });
	return true;
}

/** A nota do faturamento ou, no espelho, a cópia dela (das empresas liberadas); null se já respondeu. */
async function abrirNota(req, res, espelho) {
	if (!espelho) {
		const p = PERMISSOES.tributos;
		if (await negado(req, res, p, 'alterar os tributos do faturamento', `${CAMINHO} &gt; Marcar ${p.nome} (${p.codigo})`)) return null;
		return carregar(req, res);
	}
	const p = PERMISSAO_ESPELHO.corrigir;
	if (await negado(req, res, p, 'alterar os tributos do faturamento espelho', p.caminho)) return null;
	const nota = await espelhoFiscal.lerNota(req, helper.verificarDecodificarPk(req.params.id));
	return { ...nota, numero_nf: nota.numero };
}

const rota = (contexto, fn, espelho) => async (req, res) => {
	try {
		const nota = await abrirNota(req, res, espelho);
		if (!nota) return null;
		return await fn(req, res, nota);
	} catch (erro) {
		if (erro instanceof tributos.ErroTributos) return res.status(erro.status).json({ message: erro.message, ...erro.extra });
		if (erro instanceof espelhoFiscal.ErroEspelho) {
			return res.status({ nao_encontrado: 404, sped_gerado: 409 }[erro.tipo] || 422).json({ message: erro.message, tipo: erro.tipo, ...(erro.detalhes || {}) });
		}
		console.error(`Erro ao ${contexto}:`, erro);
		return res.headersSent ? null : res.status(500).json({ message: `Não foi possível ${contexto}. Nada foi gravado.` });
	}
};

/** Log da nota e dos títulos, depois do commit (falha no log não desfaz a gravação). */
async function registrar(req, r, nota, descricao, espelho) {
	if (r.diferencas.totais.length || r.diferencas.itens.length) {
		await auditoria.registrar(req, {
			...(espelho ? { tabela: 'cad_nf_espelho', entidade: 'Nota do espelho fiscal' } : { tabela: 'cad_nf', entidade: 'Faturamento' }),
			registroId: Number(r.nota.CODIGO), acao: 'A', ...tributos.paraLog(r.diferencas), descricao: `${espelho ? espelhoFiscal.descrever(nota) : `NF ${r.nota.NUMERO_NF}`} - ${descricao}`,
		});
	}
	for (const log of r.logs) await auditoria.registrar(req, log);
}

const resposta = (r, message) => ({ message, alterados: r.diferencas.itens.length, diferencas: r.diferencas, parcelas: r.parcelas, avisos: r.avisos, impedimento: r.impedimento || '' });
const mudou = (r) => r.diferencas.totais.length > 0 || r.diferencas.itens.length > 0;
const marcado = (v) => v === true || v === 'S';

/** SPED Fiscal já gerado no mês da nota do espelho: [] fora do espelho ou sem arquivo. */
const spedDaNota = async (nota, espelho) => (espelho && nota.data_saida_entrada ? espelhoFiscal.spedGerado([nota.filial], nota.data_saida_entrada, nota.data_saida_entrada) : []);
const avisoSped = (gerados) => gerados.map((g) => `O SPED Fiscal de ${String(g.mes).padStart(2, '0')}/${g.ano} já foi gerado: depois de alterar, gere o arquivo de novo e retifique o entregue.`);

/** As quatro rotas, para o faturamento ou para o espelho. */
function rotas(espelho) {
	const onde = espelho ? ' no espelho' : '';
	const gravarOuComparar = async (req, res, nota, { gravar, acao, executar, descricao, feito, igual }) => {
		const gerados = await spedDaNota(nota, espelho);
		if (gravar) espelhoFiscal.exigirConfirmacaoSped(gerados, marcado(req.body && req.body.confirmar_sped), acao);
		const r = await executar();
		if (gravar) await registrar(req, r, nota, descricao, espelho);
		else if (mudou(r)) r.avisos.unshift(...avisoSped(gerados));
		return res.json(resposta(r, !mudou(r) ? igual : gravar ? feito : 'Compare os valores antes de gravar.'));
	};
	return {
		edicao: rota('abrir os tributos da nota', async (req, res, nota) => {
			const dados = await tributos.ler(nota.codigo, { espelho });
			return res.json(espelho ? { ...dados, avisos: avisoSped(await spedDaNota(nota, espelho)) } : dados);
		}, espelho),
		calcular: rota('calcular os tributos', async (req, res, nota) => res.json(await tributos.calcular(nota.codigo, req.body || {}, { espelho })), espelho),
		alterar: rota('alterar os tributos da nota', (req, res, nota) => {
			const corpo = req.body || {};
			const gravar = !marcado(corpo.simular);
			return gravarOuComparar(req, res, nota, {
				gravar, acao: 'alterar os tributos', executar: () => tributos.alterar(nota.codigo, corpo, { gravar, espelho }),
				descricao: 'tributos alterados', feito: `Tributos da NF ${nota.numero_nf} alterados${onde}.`, igual: 'Nada foi alterado.',
			});
		}, espelho),
		recalcular: rota('recalcular os tributos da nota', async (req, res, nota) => {
			const corpo = req.body || {};
			const gravar = marcado(corpo.gravar);
			const p = PERMISSAO_ESPELHO.recalcular;
			if (gravar && espelho && await negado(req, res, p, p.acao, p.caminho)) return null;
			return gravarOuComparar(req, res, nota, {
				gravar, acao: 'recalcular os tributos', executar: () => tributos.recalcular(nota.codigo, corpo, { gravar, espelho }),
				descricao: 'tributos recalculados pelas regras fiscais', feito: `Tributos da NF ${nota.numero_nf} recalculados pelas regras fiscais${onde}.`,
				igual: 'Os tributos da nota já estão iguais aos das regras fiscais.',
			});
		}, espelho),
	};
}

module.exports = { ...rotas(false), espelho: rotas(true) };
