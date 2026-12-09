const b = require('../baixa/banco');
const helper = require('../../../utils/helper.util');
const consulta = require('./consulta');
const regras = require('./regras');

const { ErroVencDesc, codigoReal, chaveReferencia } = regras;

/*
 * Gravação do cadastro de vencimentos/descontos (CadVencDesc.pas e VencDesc.pas do desktop), numa transação:
 * cabeçalho em cad_venc_desc e os códigos nos sistemas de folha em itens_planilhaholerit (apagados e gravados de
 * novo, como o desktop). Correções (docs/vencimento_desconto/01_levantamento.md):
 *   - descrição repetida é barrada ao incluir ou ao mudar a descrição (o SAX acha o evento pela descrição em relatórios);
 *   - um código novo que já está ligado a outro evento no mesmo sistema é barrado: a importação da planilha pega o
 *     primeiro evento que achar. Os conflitos que já existem no banco continuam (a tela mostra o aviso);
 *   - sistema de folha conferido no banco;
 *   - exclusão só de eventos sem holerites (o desktop excluía e deixava os itens dos holerites órfãos), levando junto
 *     os códigos nos sistemas; tudo ou nada.
 */

const n = (v) => Number(v) || 0;
const pk = (v) => helper.verificarCodificarPk(n(v));
const invalido = (erros) => new ErroVencDesc('invalido', erros.join(' '), { erros });

/** Problemas que dependem do banco: descrição repetida, sistemas inexistentes e códigos ligados a outro evento. */
async function conferirNoBanco(d, codigo, antes, t) {
	const erros = [];
	if (!antes || antes.descricao.toUpperCase() !== d.descricao) {
		const [repetido] = await b.consultar(`SELECT CODIGO codigo FROM ${b.FIN()}.cad_venc_desc
			WHERE UPPER(TRIM(DESCRICAO)) = :descricao AND CODIGO <> :codigo LIMIT 1`, { descricao: d.descricao, codigo }, t);
		if (repetido) erros.push(`Já existe o vencimento/desconto "${d.descricao}" (código ${pk(repetido.codigo)}).`);
	}
	if (!d.referencias.length) return erros;

	const ids = [...new Set(d.referencias.map((r) => r.sistema))];
	const existentes = new Set((await b.consultar(`SELECT ID id FROM ${b.FIN()}.sistema_folha WHERE ID IN (:ids)`, { ids }, t)).map((s) => n(s.id)));
	ids.filter((id) => !existentes.has(id)).forEach((id) => erros.push(`O sistema de folha ${pk(id)} não existe.`));

	// Só os códigos que este evento ainda não tinha: os conflitos antigos ficam como estão
	const jaTinha = new Set((antes ? antes.referencias : []).map((r) => chaveReferencia({ sistema: codigoReal(r.sistema), codigo: r.codigo })));
	const novas = d.referencias.filter((r) => !jaTinha.has(chaveReferencia(r)));
	if (!novas.length) return erros;
	const repl = { codigo };
	const pares = novas.map((r, i) => {
		repl[`c${i}`] = r.codigo;
		repl[`s${i}`] = r.sistema;
		return `(o.CODIGO = :c${i} AND o.SISTEMA_FOLHA_ID = :s${i})`;
	});
	const conflitos = await b.consultar(`SELECT o.CODIGO codigo, o.SISTEMA_FOLHA_ID sistema, o.VENC_DESC_ID evento,
			IFNULL(v.DESCRICAO, '') evento_nome, IFNULL(s.DESCRICAO, '') sistema_nome
		FROM ${b.FIN()}.itens_planilhaholerit o
		LEFT JOIN ${b.FIN()}.cad_venc_desc v ON v.CODIGO = o.VENC_DESC_ID
		LEFT JOIN ${b.FIN()}.sistema_folha s ON s.ID = o.SISTEMA_FOLHA_ID
		WHERE o.VENC_DESC_ID <> :codigo AND (${pares.join(' OR ')}) ORDER BY o.VENC_DESC_ID`, repl, t);
	for (const c of conflitos) {
		erros.push(`O código ${c.codigo} do sistema ${String(c.sistema_nome).trim() || pk(c.sistema)} já está ligado a ${pk(c.evento)} - ${String(c.evento_nome).trim()}.`);
	}
	return erros;
}

/** Avisos que não impedem a gravação. */
function avisos(antes, depois) {
	if (!antes || antes.tipo === depois.tipo || !antes.holerites) return [];
	const qtd = antes.holerites.toLocaleString('pt-BR');
	return [`O tipo mudou para ${regras.TIPOS[depois.tipo].toLowerCase()}. ${qtd} holerite(s) já usam este evento e continuam com os valores como foram lançados.`];
}

/**
 * Inclui (id vazio) ou altera o evento com os códigos nos sistemas de folha.
 * Devolve { antes, depois, avisos } (antes = null ao incluir).
 */
async function salvar(id, corpo, transaction = null) {
	const est = await consulta.estrutura(transaction);
	const d = regras.normalizar(corpo);
	const erros = regras.validar(d);
	if (d.referencias.length && !est.itens) erros.push('O banco desta empresa não tem os códigos de sistemas de folha. Atualize o banco pelo MaestriaTech desktop.');
	if (erros.length) throw invalido(erros);

	return b.emTransacao(transaction, async (t) => {
		let codigo = id ? codigoReal(id) : 0;
		let antes = null;
		if (id) {
			const [trava] = await b.consultar(`SELECT CODIGO FROM ${b.FIN()}.cad_venc_desc WHERE CODIGO = :codigo FOR UPDATE`, { codigo }, t);
			if (!trava) throw new ErroVencDesc('nao_encontrado', `Vencimento/desconto ${id} não encontrado.`);
			antes = await consulta.lerOuFalhar(codigo, t);
		}
		const problemas = await conferirNoBanco(d, codigo, antes, t);
		if (problemas.length) throw invalido(problemas);

		const dados = { descricao: d.descricao, referencia: d.referencia, tipo: d.tipo };
		if (codigo) {
			await b.executar(`UPDATE ${b.FIN()}.cad_venc_desc SET DESCRICAO = :descricao, REFERENCIA = :referencia, VENC_DESC = :tipo
				WHERE CODIGO = :codigo`, { ...dados, codigo }, t);
		} else {
			codigo = await b.inserir(`INSERT INTO ${b.FIN()}.cad_venc_desc (DESCRICAO, REFERENCIA, VENC_DESC) VALUES (:descricao, :referencia, :tipo)`, dados, t);
		}
		if (est.itens) {
			await b.executar(`DELETE FROM ${b.FIN()}.itens_planilhaholerit WHERE VENC_DESC_ID = :codigo`, { codigo }, t);
			for (const r of d.referencias) {
				await b.inserir(`INSERT INTO ${b.FIN()}.itens_planilhaholerit (VENC_DESC_ID, CODIGO, DESCRICAO, SISTEMA_FOLHA_ID)
					VALUES (:codigo, :ref, :descricao, :sistema)`, { codigo, ref: r.codigo, descricao: r.descricao, sistema: r.sistema }, t);
			}
		}
		const depois = await consulta.lerOuFalhar(codigo, t);
		return { antes, depois, avisos: avisos(antes, depois) };
	});
}

/**
 * Exclui os eventos informados (códigos separados por vírgula), tudo ou nada: se algum não existir ou for usado em
 * holerites, nenhum é excluído. Devolve os registros excluídos (para o log).
 */
async function excluir(ids, transaction = null) {
	const est = await consulta.estrutura(transaction);
	const codigos = [...new Set(String(ids ?? '').split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroVencDesc('invalido', 'Informe os vencimentos/descontos a excluir.');

	return b.emTransacao(transaction, async (t) => {
		await b.consultar(`SELECT CODIGO FROM ${b.FIN()}.cad_venc_desc WHERE CODIGO IN (:codigos) FOR UPDATE`, { codigos }, t);
		const registros = [];
		for (const codigo of codigos) {
			const r = await consulta.ler(codigo, t);
			if (r) registros.push(r);
		}
		const achados = new Set(registros.map((r) => codigoReal(r.codigo)));
		const faltando = codigos.filter((c) => !achados.has(c)).map(pk);
		if (faltando.length) throw new ErroVencDesc('nao_encontrado', `Vencimento(s)/desconto(s) não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);

		const bloqueados = registros.filter((r) => r.holerites > 0).map((r) => ({
			codigo: r.codigo, nome: r.descricao, usos: [`${r.holerites.toLocaleString('pt-BR')} holerite${r.holerites === 1 ? '' : 's'}`],
		}));
		if (bloqueados.length) {
			const lista = bloqueados.map((x) => `${x.nome} (cód. ${x.codigo}): ${x.usos.join(', ')}`).join('; ');
			throw new ErroVencDesc('em_uso', `Nada foi excluído. Usados em holerites: ${lista}. Um evento usado em holerites não pode ser excluído.`, { bloqueados });
		}

		if (est.itens) await b.executar(`DELETE FROM ${b.FIN()}.itens_planilhaholerit WHERE VENC_DESC_ID IN (:codigos)`, { codigos }, t);
		await b.executar(`DELETE FROM ${b.FIN()}.cad_venc_desc WHERE CODIGO IN (:codigos)`, { codigos }, t);
		return registros;
	});
}

module.exports = { conferirNoBanco, avisos, salvar, excluir };
