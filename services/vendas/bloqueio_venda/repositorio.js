const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { CAMPOS, COLUNAS } = require('./campos');
const regras = require('./regras');

/*
 * Leitura e gravação dos Parâmetros de bloqueio de vendas (principal.bloq_venda, uma linha). Diferenças de propósito
 * para o desktop (btnGravarClick):
 *   - grava só as colunas que o banco tem: o desktop sempre gravava CONTROLE_SUCATA e MAXIMO_VARIACAO_ABAIXO e a
 *     gravação falhava nos 38 bancos que não têm essas colunas;
 *   - altera a linha pelo código, numa transação (o desktop fazia UPDATE sem WHERE e relia a tabela antes, sem trava);
 *   - grava S/N pelo valor (o desktop gravava a posição do combo, 1/2, que só dava certo porque o ENUM começa por 'S');
 *   - valores conferidos (dias inteiros, percentuais e valores com limite) e SQL parametrizado.
 */

const semCrase = (banco) => String(banco).replace(/`/g, '');
const cacheColunas = bancoEmpresa.porEmpresa(() => ({ promessa: null }));

/** Colunas que a tabela bloq_venda tem neste banco (lidas uma vez por empresa). */
function colunas(tr = null) {
	const cache = cacheColunas();
	if (!cache.promessa) {
		cache.promessa = b.consultar(`SELECT COLUMN_NAME AS coluna FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'bloq_venda'`, { banco: semCrase(b.PRI()) }, tr)
			.then((linhas) => {
				if (!linhas.length) throw regras.erro(422, 'Este banco ainda não tem a tabela dos parâmetros de bloqueio de vendas. Atualize o MaestriaTech desktop e abra a tela de novo.');
				return new Set(linhas.map((l) => l.coluna));
			})
			.catch((e) => { cache.promessa = null; throw e; });
	}
	return cache.promessa;
}

/** Bloqueio por grupo de empresas ligado nos Parâmetros do sistema (parametros.BLOQUEAR_GRUPO). */
async function bloqueioPorGrupo(tr = null) {
	const [p] = await b.consultar(`SELECT BLOQUEAR_GRUPO AS g FROM ${b.PRI()}.parametros LIMIT 1`, {}, tr).catch(() => []);
	return !!p && p.g === 'S';
}

/** Linha gravada (a de menor código) ou null. */
async function linha(tr = null, { travar = false } = {}) {
	const tem = await colunas(tr);
	const lista = ['CODIGO', ...COLUNAS.filter((c) => tem.has(c))];
	const [l] = await b.consultar(`SELECT ${lista.map((c) => `\`${c}\``).join(', ')} FROM ${b.PRI()}.bloq_venda ORDER BY CODIGO LIMIT 1 ${travar ? 'FOR UPDATE' : ''}`, {}, tr);
	return l || null;
}

/** Parâmetros no formato da tela, com o que o banco tem e se o bloqueio por grupo está ligado. */
async function ler(tr = null) {
	const tem = await colunas(tr);
	const l = await linha(tr);
	return {
		...regras.paraTela(l), gravado: !!l, codigo: l ? Number(l.CODIGO) : 0, bloqueio_grupo: await bloqueioPorGrupo(tr),
		indisponiveis: CAMPOS.filter((c) => !tem.has(c.coluna)).map((c) => c.chave),
	};
}

/** Grava (inclui a linha quando o banco ainda não tem). Devolve { antes, depois } no formato da tela (para o log). */
function gravar(dados) {
	return b.emTransacao(null, async (tr) => {
		const tem = await colunas(tr);
		const valores = regras.normalizar(dados, tem);
		const atual = await linha(tr, { travar: true });
		const antes = atual ? await ler(tr) : null;
		const nomes = Object.keys(valores);
		if (atual) {
			await b.executar(`UPDATE ${b.PRI()}.bloq_venda SET ${nomes.map((c) => `\`${c}\` = :${c}`).join(', ')} WHERE CODIGO = :codigo`, { ...valores, codigo: atual.CODIGO }, tr);
		} else {
			await b.executar(`INSERT INTO ${b.PRI()}.bloq_venda (${nomes.map((c) => `\`${c}\``).join(', ')}) VALUES (${nomes.map((c) => `:${c}`).join(', ')})`, valores, tr);
		}
		return { antes, depois: await ler(tr) };
	});
}

module.exports = { colunas, ler, gravar };
