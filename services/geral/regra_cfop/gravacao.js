const b = require('../../financeiro/baixa/banco');
const t = require('./tabelas');
const regras = require('./regras');
const consulta = require('./consulta');
const rf = require('../regras_filiais');

/*
 * Gravação das regras de CFOP (CadRegraCFOP.SpeedButton3Click e RegrasCFOP "Excluir" do desktop), numa transação: a
 * regra e os itens das listas juntos. Diferenças de propósito:
 *   - código da regra nova acima de qualquer código que as transações listem (o desktop relia "a última com estas
 *     condições" depois do INSERT, e o MySQL reaproveita o código de regra excluída: a nova entraria sozinha nas
 *     transações da antiga);
 *   - a regra listada em alguma transação não é excluída (o desktop excluía e a transação ficava apontando para nada);
 *   - trocar entrada/saída da regra que está em transações recusado: o cálculo só olha as regras do sentido da
 *     transação, e a regra deixaria de valer nelas sem aviso;
 *   - o CFOP repetido no mesmo sentido continua recusado, como no desktop; o par que já existia não impede alterar;
 *   - os itens das listas conferidos (o desktop gravava o código digitado mesmo sem cadastro); SQL com parâmetros.
 */

/** Confere os itens das listas e os cadastros da condicional. Lança ErroBaixa(422) com o que não existe. */
async function conferir(tr, nova) {
	const problemas = [];
	const c = nova.colunas;
	const listas = [['P', c.SUBAPLIC_PROD, `Produtos (${(t.LISTAS_PRODUTO[c.SUBAPLIC_PROD] || '').toLowerCase()})`],
		['S', c.SUBAPLIC_SERV, `Serviços (${(t.LISTAS_SERVICO[c.SUBAPLIC_SERV] || '').toLowerCase()})`]];
	for (const [prodServ, lista, rotulo] of listas) {
		const codigos = nova.itens.filter((x) => x.tipo === prodServ).map((x) => x.codigo);
		if (!codigos.length) continue;
		const mapa = await consulta.nomes(consulta.fonteDaLista(prodServ, lista), codigos, tr);
		const faltam = codigos.filter((x) => !mapa.has(x));
		if (faltam.length) problemas.push(`${rotulo}: ${faltam.join(', ')} não encontrado(s).`);
	}
	if (c.APLIC_PROD === 'C') {
		const PUB = b.PUB();
		const [n] = await b.consultar(`SELECT (SELECT COUNT(*) FROM ${PUB}.cad_pgru WHERE CODIGO = :g) AS grupo,
			(SELECT COUNT(*) FROM ${PUB}.subgrupos WHERE COD_GRUPO = :g AND CODIGO = :s) AS subgrupo, (SELECT COUNT(*) FROM ${PUB}.cad_pmar WHERE CODIGO = :m) AS marca,
			(SELECT COUNT(*) FROM ${PUB}.class_fiscal WHERE CODIGO = :c) AS classificacao, (SELECT COUNT(*) FROM ${PUB}.cad_forn WHERE CODIGO = :f) AS fornecedor`,
		{ g: c.GRUPO, s: c.SUBGRUPO, m: c.MARCA, c: c.CLASS_FISCAL, f: c.FORNECEDOR }, tr);
		[['GRUPO', 'grupo', 'grupo'], ['SUBGRUPO', 'subgrupo', 'subgrupo (no grupo escolhido)'], ['MARCA', 'marca', 'marca'], ['CLASS_FISCAL', 'classificacao', 'classificação fiscal'],
			['FORNECEDOR', 'fornecedor', 'fornecedor']].forEach(([coluna, campo, rotulo]) => {
			if (c[coluna] && !Number(n[campo])) problemas.push(`Produtos (condicional): ${rotulo} ${c[coluna]} não encontrado(a).`);
		});
	}
	if (problemas.length) throw regras.erro(422, problemas.join(' '), problemas);
}

const textoTransacao = (x) => `${x.codigo} - ${x.nome} (empresa ${x.filial})`;
const resumoTransacoes = (lista, max = 5) => `${lista.slice(0, max).map(textoTransacao).join(', ')}${lista.length > max ? ` e mais ${lista.length - max}` : ''}`;
/** Transações que usam a regra para a mensagem: as de empresas não liberadas (`filiais`) só pela quantidade. */
function textoUsos(usos, filiais, max = 5) {
	const { liberadas, ocultas } = rf.separar(usos, filiais, (x) => x.filial);
	const fora = ocultas.length === 1 ? '1 transação de empresa não liberada para você' : `${ocultas.length} transações de empresas não liberadas para você`;
	return [liberadas.length && `transações ${resumoTransacoes(liberadas, max)}`, ocultas.length && fora].filter(Boolean).join(' e em ');
}

/** Grava a regra (nova sem `codigo`). Recusa (409) o CFOP repetido no mesmo sentido. Devolve { antes, depois } (para o log). */
async function gravar(codigo, dados, { filiais = null, transaction = null } = {}) {
	const nova = regras.normalizar(dados);
	const c = nova.colunas;
	return b.emTransacao(transaction, async (tr) => {
		const gravada = codigo ? await consulta.bruta(codigo, tr, { travar: true }) : null;
		if (codigo && !gravada) throw regras.erro(404, `Regra de CFOP ${codigo} não encontrada.`);
		await conferir(tr, nova);
		const repetidas = await b.consultar(`SELECT CODIGO AS codigo, DESCRICAO AS descricao FROM ${b.PUB()}.regras_cfop
			WHERE CFOP = :cfop AND ENT_SAI = :entSai AND CODIGO <> :codigo ORDER BY CODIGO`, { cfop: c.CFOP, entSai: c.ENT_SAI, codigo: Number(codigo) || 0 }, tr);
		// O par repetido que já existia (há 1 nos bancos reais) não impede alterar a regra, só o novo
		const novas = gravada && regras.mesmoCfop(gravada.colunas, c) ? [] : repetidas;
		if (novas.length) {
			const o = novas[0];
			throw regras.erro(409, `A regra ${o.codigo} - ${o.descricao} já usa o CFOP ${c.CFOP} na ${t.ENT_SAI[c.ENT_SAI].toLowerCase()}. Só pode haver uma regra por CFOP e sentido: altere aquela regra ou use outro CFOP.`,
				{ conflito: o.codigo });
		}
		if (gravada && gravada.colunas.ENT_SAI !== c.ENT_SAI) {
			const usos = (await consulta.transacoesDas([Number(codigo)], tr)).get(Number(codigo)) || [];
			if (usos.length) {
				throw regras.erro(409, `A regra está em ${textoUsos(usos, filiais)}. Trocar entrada/saída faria a regra deixar de valer nelas: tire a regra dessas transações antes, ou cadastre uma regra nova para o outro sentido.`,
					{ transacoes: rf.separar(usos, filiais, (x) => x.filial).liberadas });
			}
		}
		const antes = gravada ? await consulta.ler(codigo, tr) : null;
		const colunas = Object.keys(c);
		let id = gravada ? Number(gravada.colunas.CODIGO) : 0;
		if (gravada) {
			await b.executar(`UPDATE ${b.PUB()}.regras_cfop SET ${colunas.map((k) => `\`${k}\` = :${k}`).join(', ')} WHERE CODIGO = :id`, { ...c, id }, tr);
		} else {
			id = await consulta.proximoCodigo(tr);
			await b.executar(`INSERT INTO ${b.PUB()}.regras_cfop (CODIGO, ${colunas.map((k) => `\`${k}\``).join(', ')}) VALUES (:id, ${colunas.map((k) => `:${k}`).join(', ')})`, { ...c, id }, tr);
		}
		await b.executar(`DELETE FROM ${b.PUB()}.itens_regra_cfop WHERE REGRA = :id`, { id }, tr);
		for (const x of nova.itens) {
			await b.executar(`INSERT INTO ${b.PUB()}.itens_regra_cfop (PROD_SERV, COD_ITEM, REGRA) VALUES (:tipo, :item, :id)`, { tipo: x.tipo, item: x.codigo, id }, tr);
		}
		return { antes, depois: await consulta.ler(id, tr) };
	});
}

/** Exclui as regras (tudo ou nada) com os itens. Recusa (409) as listadas em transações. Devolve as excluídas (para o log). */
async function excluir(codigos, { filiais = null } = {}) {
	const lista = [...new Set(codigos.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos uma regra.');
	return b.emTransacao(null, async (tr) => {
		const alvos = [];
		for (const codigo of lista) {
			const r = await consulta.ler(codigo, tr);
			if (!r) throw regras.erro(404, `Regra de CFOP ${codigo} não encontrada.`);
			alvos.push(r);
		}
		const emUso = alvos.filter((r) => r.transacoes.length);
		if (emUso.length) {
			const texto = emUso.map((r) => `regra ${r.codigo} (${textoUsos(r.transacoes, filiais, 3)})`).join('; ');
			throw regras.erro(409, `Nenhuma regra foi excluída: ${texto}. Tire a regra das transações antes de excluir, ou só inative a regra.`,
				{ em_uso: emUso.map((r) => r.codigo) });
		}
		for (const r of alvos) {
			await b.executar(`DELETE FROM ${b.PUB()}.itens_regra_cfop WHERE REGRA = :c`, { c: r.codigo }, tr);
			await b.executar(`DELETE FROM ${b.PUB()}.regras_cfop WHERE CODIGO = :c`, { c: r.codigo }, tr);
		}
		return alvos;
	});
}

module.exports = { gravar, excluir };
