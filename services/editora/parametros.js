const c = require('./comum');

/*
 * Editora > Parâmetros gerais (SAX desktop: u_cadastroparametroEditora.pas, uParametroEditora.pas): os status que as
 * rotinas da Editora aplicam ao contrato, por empresa (principal.editora_parametros, uma linha por empresa). O contrato
 * novo recebe o status inicial e os lotes de envio usam os outros três. Status em branco é gravado nulo, como o desktop.
 */

const CAMPOS = [
	{ chave: 'inicial', coluna: 'STATUS_INICIAL_CONTRATO', rotulo: 'Status inicial do contrato', ajuda: 'Status que o contrato novo da Editora recebe no cadastro do MaestriaTech desktop.' },
	{ chave: 'inadimplente', coluna: 'STATUS_INADIMPLENTE_LOTE_ENVIO', rotulo: 'Alterar contratos inadimplentes em lote de envio para', ajuda: 'Aplicado ao contrato com parcela vencida quando o lote de envio é gerado.' },
	{ chave: 'recebimento', coluna: 'STATUS_RECEBER_PARC_CONTRATO', rotulo: 'Ao receber parcela do contrato suspenso', ajuda: 'Aplicado quando o MaestriaTech desktop recebe uma parcela do contrato que está com o status de inadimplente.' },
	{ chave: 'ultima_edicao', coluna: 'STATUS_ULTIMA_EDICAO_CONTRATO', rotulo: 'Status ao enviar a última edição do contrato', ajuda: 'Aplicado pelo lote de envio que leva a última edição da assinatura.' },
];
const ROTULOS = Object.fromEntries(CAMPOS.map((x) => [x.chave, x.rotulo]));

/** Status que servem para contrato: os ativos marcados "Mostrar em contrato" e os já escolhidos em alguma empresa. */
async function status() {
	const emUso = CAMPOS.map((x) => `s.CODIGO IN (SELECT ${x.coluna} FROM ${c.PRI()}.editora_parametros)`).join(' OR ');
	return c.b.consultar(`SELECT s.CODIGO AS codigo, TRIM(s.DESCRICAO) AS nome FROM ${c.PUB()}.cad_status s
		WHERE (s.SITUACAO = 'True' AND s.MOSTRAR_CONTRATO = 'True') OR ${emUso} ORDER BY 2`);
}

const empresas = (filtro) => c.b.consultar(`SELECT e.FILIAL AS codigo, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.RAZAO_SOCIAL)) AS nome
	FROM ${c.PRI()}.empresas e WHERE 1 = 1 ${filtro} ORDER BY e.FILIAL`);

async function ler(empresa, t = null) {
	const [l] = await c.b.consultar(`SELECT ID, ${CAMPOS.map((x) => `${x.coluna} AS ${x.chave}`).join(', ')}
		FROM ${c.PRI()}.editora_parametros WHERE EMPRESA_ID = :empresa ORDER BY ID LIMIT 1 ${t ? 'FOR UPDATE' : ''}`, { empresa }, t);
	return { id: l ? Number(l.ID) : 0, empresa, existe: !!l, ...Object.fromEntries(CAMPOS.map((x) => [x.chave, Number(l && l[x.chave]) || 0])) };
}

/** Inclui ou altera os parâmetros da empresa. Devolve { antes, depois } com os códigos gravados. */
async function gravar(empresa, corpo) {
	const valores = Object.fromEntries(CAMPOS.map((x) => [x.chave, Number(corpo[x.chave]) || 0]));
	const validos = new Set((await status()).map((s) => Number(s.codigo)));
	const erros = CAMPOS.filter((x) => valores[x.chave] && !validos.has(valores[x.chave])).map((x) => `${x.rotulo}: escolha um status de contrato da lista.`);
	if (erros.length) throw c.erro(422, erros.join(' '), erros);
	return c.b.emTransacao(null, async (t) => {
		const antes = await ler(empresa, t);
		const repl = { empresa, id: antes.id, ...Object.fromEntries(CAMPOS.map((x) => [x.chave, valores[x.chave] || null])) };
		if (antes.existe) {
			await c.b.executar(`UPDATE ${c.PRI()}.editora_parametros SET ${CAMPOS.map((x) => `${x.coluna} = :${x.chave}`).join(', ')} WHERE ID = :id`, repl, t);
		} else {
			await c.b.inserir(`INSERT INTO ${c.PRI()}.editora_parametros (EMPRESA_ID, ${CAMPOS.map((x) => x.coluna).join(', ')})
				VALUES (:empresa, ${CAMPOS.map((x) => `:${x.chave}`).join(', ')})`, repl, t);
		}
		return { antes: antes.existe ? antes : null, depois: await ler(empresa, t) };
	});
}

/** Registro para o log: o nome de cada status no lugar do código. */
async function paraLog(p) {
	if (!p) return null;
	const nomes = new Map((await status()).map((s) => [Number(s.codigo), s.nome]));
	return Object.fromEntries(CAMPOS.map((x) => [x.chave, nomes.get(p[x.chave]) || '']));
}

module.exports = { CAMPOS, ROTULOS, status, empresas, ler, gravar, paraLog };
