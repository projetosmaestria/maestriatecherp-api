const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { carregar } = require('./faturamento_alteracoes')._interno;
const { PERMISSOES } = require('./faturamento_documentos');
const tributos = require('../../services/financeiro/tributos_nota');

/*
 * Gerenciador de faturamentos > Alterar tributos (033.19; services/financeiro/tributos_nota):
 *   GET  /faturamentos/:id/tributos/edicao       a nota para a tela (campos liberados, itens, totais)
 *   POST /faturamentos/:id/tributos/calcular     valores dos itens com o que foi digitado (não grava)
 *   POST /faturamentos/:id/tributos/recalcular   nota inteira pelas regras: compara; com gravar, regrava
 *   PUT  /faturamentos/:id/tributos              grava os itens (ou os totais da nota de complemento); com simular, só o antes e depois
 * Nota fora da visibilidade do usuário responde 404. Título impedindo as parcelas ou nota alterada por outra pessoa: 409.
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 033 - Gerenciador de faturamentos';

const rota = (contexto, fn) => async (req, res) => {
	try {
		const p = PERMISSOES.tributos;
		if (!(await helper.verificarPermissao(p.codigo, req.userId))) {
			return res.status(403).json({ message: `Você não tem permissão para alterar os tributos do faturamento.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${p.nome} (${p.codigo})</small>` });
		}
		const nota = await carregar(req, res);
		if (!nota) return null;
		return await fn(req, res, nota);
	} catch (erro) {
		if (erro instanceof tributos.ErroTributos) return res.status(erro.status).json({ message: erro.message, ...erro.extra });
		console.error(`Erro ao ${contexto}:`, erro);
		return res.headersSent ? null : res.status(500).json({ message: `Não foi possível ${contexto}. Nada foi gravado.` });
	}
};

/** Log da nota e dos títulos, depois do commit (falha no log não desfaz a gravação). */
async function registrar(req, r, descricao) {
	const nota = r.nota;
	if (r.diferencas.totais.length || r.diferencas.itens.length) {
		await auditoria.registrar(req, { tabela: 'cad_nf', entidade: 'Faturamento', registroId: Number(nota.CODIGO), acao: 'A', ...tributos.paraLog(r.diferencas), descricao: `NF ${nota.NUMERO_NF} - ${descricao}` });
	}
	for (const log of r.logs) await auditoria.registrar(req, log);
}

const resposta = (r, message) => ({ message, alterados: r.diferencas.itens.length, diferencas: r.diferencas, parcelas: r.parcelas, avisos: r.avisos, impedimento: r.impedimento || '' });
const mudou = (r) => r.diferencas.totais.length > 0 || r.diferencas.itens.length > 0;

module.exports.edicao = rota('abrir os tributos da nota', async (req, res, nota) => res.json(await tributos.ler(nota.codigo)));

module.exports.calcular = rota('calcular os tributos', async (req, res, nota) => res.json(await tributos.calcular(nota.codigo, req.body || {})));

module.exports.alterar = rota('alterar os tributos da nota', async (req, res, nota) => {
	const corpo = req.body || {};
	const gravar = !(corpo.simular === true || corpo.simular === 'S');
	const r = await tributos.alterar(nota.codigo, corpo, { gravar });
	if (gravar) await registrar(req, r, 'tributos alterados');
	const texto = gravar ? `Tributos da NF ${nota.numero_nf} alterados.` : 'Compare os valores antes de gravar.';
	res.json(resposta(r, mudou(r) ? texto : 'Nada foi alterado.'));
});

module.exports.recalcular = rota('recalcular os tributos da nota', async (req, res, nota) => {
	const corpo = req.body || {};
	const gravar = corpo.gravar === true || corpo.gravar === 'S';
	const r = await tributos.recalcular(nota.codigo, corpo, { gravar });
	if (gravar) await registrar(req, r, 'tributos recalculados pelas regras fiscais');
	const texto = gravar ? `Tributos da NF ${nota.numero_nf} recalculados pelas regras fiscais.` : 'Compare os valores antes de gravar.';
	res.json(resposta(r, mudou(r) ? texto : 'Os tributos da nota já estão iguais aos das regras fiscais.'));
});
