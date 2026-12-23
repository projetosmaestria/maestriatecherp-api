const base = require('../sped_fiscal/bloco0');
const { tipoItem } = require('../sped_fiscal/tipo_item');
const { cortar, algarismos, alfanumerico, limparTexto } = require('../sped_fiscal/formatar');
const { REGIME, r2 } = require('./regras');

/*
 * SPED PIS/COFINS: bloco 0. Aqui os cadastros (0150, 0190, 0200, 0205 e 0400) são filhos do estabelecimento (0140) e só levam
 * o que os documentos daquele estabelecimento citam. O 0500 é um só, no fim do bloco. As leituras são as do SPED Fiscal.
 */

const texto = (v) => String(v ?? '').trim();
const isoData = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));
const vazioSeZero = (v) => { const t = alfanumerico(v); return /^0*$/.test(t) ? '' : t; };
/** Nome sem acentos e só com os caracteres que o Guia aceita no campo 08 do 0000. */
const semAcento = (v) => limparTexto(v).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9 /,.\-@:&*+_<>()!?'$%]/g, ' ').replace(/\s+/g, ' ').trim();

/** Atividade preponderante pela divisão do CNAE; a opção `atividade` vale antes. '' = sem CNAE válido. */
function atividade(cnae) {
	const d = Number(algarismos(cnae).slice(0, 2));
	if (!d) return '';
	if (d >= 5 && d <= 33) return '0';
	if (d >= 45 && d <= 47) return '2';
	if (d === 68) return '4';
	return d >= 35 ? '1' : '9';
}

function montar0000(ctx, m) {
	const { opcoes } = ctx;
	let ativ = texto(opcoes.atividade);
	if (!/^[0-49]$/.test(ativ)) {
		ativ = atividade(m.CNAE);
		if (!ativ) {
			ativ = '9';
			ctx.avisos.push({ reg: '0000', chave: `empresa ${m.FILIAL}`, mensagem: 'Empresa sem CNAE no cadastro: a atividade preponderante saiu como "outras". Informe a atividade.' });
		}
	}
	const retificadora = String(opcoes.finalidade ?? '0') === '1';
	const recibo = alfanumerico(opcoes.reciboAnterior);
	if (retificadora && !recibo) ctx.bloqueios.push({ reg: '0000', chave: '', mensagem: 'Arquivo retificador sem o número do recibo do arquivo anterior.' });
	return {
		REG: '0000', COD_VER: ctx.codVer, TIPO_ESCRIT: retificadora ? '1' : '0', IND_SIT_ESP: '', NUM_REC_ANTERIOR: retificadora ? recibo : '', DT_INI: ctx.dtIni, DT_FIN: ctx.dtFin,
		NOME: cortar(semAcento(m.RAZAO_SOCIAL), 100), CNPJ: base.documento(m.CNPJ, 14), UF: texto(m.ESTADO).toUpperCase(), COD_MUN: base.municipio(m.COD_CIDADE_IBGE),
		SUFRAMA: base.suframa(m.SUFRAMA), IND_NAT_PJ: '00', IND_ATIV: ativ,
	};
}

function montar0100(ctx, m) {
	const c = ctx.opcoes.contador || {};
	const v = (chave, coluna) => (c[chave] !== undefined && c[chave] !== null ? c[chave] : m[coluna]);
	return {
		REG: '0100', NOME: cortar(v('nome', 'NOME_CON'), 100), CPF: base.documento(v('cpf', 'CPF_CON'), 11), CRC: cortar(alfanumerico(v('crc', 'CRC_CON')), 15),
		CNPJ: base.documento(v('cnpj', 'CNPJ_CON'), 14), CEP: base.cep(v('cep', 'CEP_CON')), END: cortar(v('endereco', 'END_CON'), 60), NUM: cortar(v('numero', 'NUM_CON'), 10),
		COMPL: cortar(v('complemento', 'COM_CON'), 60), BAIRRO: cortar(v('bairro', 'BAI_CON'), 60), FONE: base.telefone(v('fone', 'TEL_CON')), FAX: base.telefone(v('fax', 'FAX_CON')),
		EMAIL: cortar(v('email', 'EMA_CON'), 255), COD_MUN: base.municipio(v('codMun', 'COD_CIDCON_IBGE')),
	};
}

/** 0110 e, no rateio proporcional (padrão, decisão 8), o 0111 com a receita bruta do mês. */
function montar0110(ctx, resumo) {
	const { regime, opcoes } = ctx;
	const cumulativo = regime === REGIME.CUMULATIVO;
	const rateio = !cumulativo && String(opcoes.apropriacao ?? '2') !== '1';
	const r = [{
		REG: '0110', COD_INC_TRIB: regime, IND_APRO_CRED: cumulativo ? '' : (rateio ? '2' : '1'), COD_TIPO_CONT: resumo.aliquotaEspecifica ? '2' : '1', IND_REG_CUM: cumulativo ? '9' : '',
	}];
	if (rateio) {
		const b = resumo.receitaBruta;
		r.push({
			REG: '0111', REC_BRU_NCUM_TRIB_MI: b.tributada, REC_BRU_NCUM_NT_MI: b.naoTributada, REC_BRU_NCUM_EXP: b.exportacao, REC_BRU_CUM: b.cumulativa,
			REC_BRU_TOTAL: r2(b.tributada + b.naoTributada + b.exportacao + b.cumulativa),
		});
	}
	return r;
}

/** 0140 e os cadastros citados pelos documentos do estabelecimento. */
async function montar0140(ctx, empresa, ref, naturezas) {
	const { avisos, dtIni, dtFin } = ctx;
	const registros = [{
		REG: '0140', COD_EST: String(empresa.FILIAL), NOME: cortar(empresa.RAZAO_SOCIAL, 100), CNPJ: base.documento(empresa.CNPJ, 14), UF: texto(empresa.ESTADO).toUpperCase(),
		IE: base.inscricao(empresa.INSCRICAO), COD_MUN: base.municipio(empresa.COD_CIDADE_IBGE), IM: vazioSeZero(empresa.CMC), SUFRAMA: base.suframa(empresa.SUFRAMA),
	}];
	const codPart = [...ref.participantes.keys()].sort(base.ordemCodigo);
	const codItem = [...ref.itens.keys()].sort(base.ordemCodigo);
	const deTipo = (t) => codItem.filter((x) => x[0] === t).map((x) => Number(x.slice(1)));
	const [participantes, produtos, servicos, alteracoes] = await Promise.all([
		base.lerParticipantes(codPart), base.lerProdutos(deTipo('P')), base.lerServicos(deTipo('S')), base.lerAlteracoes(deTipo('P'), dtIni, dtFin),
	]);
	for (const cod of codPart) {
		const p = participantes.get(cod);
		if (p) registros.push(base.montar0150(cod, p, avisos));
		else avisos.push({ reg: '0150', chave: cod, mensagem: `${cod[0] === 'C' ? 'cliente' : 'fornecedor'} ${cod.slice(1)} não cadastrado` });
	}
	const unidades = new Map();
	const usar = (sigla, descricao) => { if (sigla && !unidades.get(sigla)) unidades.set(sigla, cortar(descricao, 255)); };
	const itens = [];
	for (const cod of codItem) {
		const usadas = [...ref.itens.get(cod)].map(base.unidade).filter(Boolean);
		if (cod[0] === 'S') {
			const s = servicos.get(Number(cod.slice(1)));
			if (!s) { avisos.push({ reg: '0200', chave: cod, mensagem: `serviço ${cod.slice(1)} não cadastrado` }); continue; }
			for (const u of usadas) usar(u, 'UNIDADE');
			itens.push({ REG: '0200', COD_ITEM: cod, DESCR_ITEM: cortar(s.APLICACAO, 255) || cod, COD_BARRA: '', COD_ANT_ITEM: '', UNID_INV: usadas[0] || '', TIPO_ITEM: '09', COD_NCM: '', EX_IPI: '',
				COD_GEN: '', COD_LST: base.codLista(s.COD_LISTA), ALIQ_ICMS: '' });
			continue;
		}
		const p = produtos.get(Number(cod.slice(1)));
		if (!p) { avisos.push({ reg: '0200', chave: cod, mensagem: `produto ${cod.slice(1)} não cadastrado` }); continue; }
		const un = base.unidadeBase(p.unidades);
		const unidInv = un ? base.unidade(un.SIGLA) : 'UN';
		usar(unidInv, un ? un.DESCRICAO : 'UNIDADE');
		for (const u of usadas) usar(u, (p.unidades.find((x) => base.unidade(x.SIGLA) === u) || {}).DESCRICAO);
		const tipo = tipoItem(p);
		const ncm = algarismos(p.NCM);
		const ncmValido = ncm.length === 8 && !/^0+$/.test(ncm);
		if (!ncmValido && tipo !== '09') avisos.push({ reg: '0200', chave: cod, mensagem: 'produto sem NCM' });
		const ex = algarismos(p.EX);
		itens.push({ REG: '0200', COD_ITEM: cod, DESCR_ITEM: cortar(p.DESCRICAO, 255) || cod, COD_BARRA: un ? base.gtin(un.CODIGO_BARRAS) : '', COD_ANT_ITEM: '', UNID_INV: unidInv, TIPO_ITEM: tipo,
			COD_NCM: ncmValido ? ncm : '', EX_IPI: ex && !/^0+$/.test(ex) ? ex.slice(0, 3) : '', COD_GEN: ncmValido ? ncm.slice(0, 2) : '', COD_LST: '', ALIQ_ICMS: '' });
		let fimAnterior = '';
		for (const a of alteracoes.get(Number(cod.slice(1))) || []) { // descrição anterior, sem períodos sobrepostos
			const [descr, ini, fim] = [cortar(a.DESCR_ANT_ITEM, 255), isoData(a.DT_INI), isoData(a.DT_FIM)];
			if (!descr || !ini || !fim || ini > fim || (fimAnterior && ini <= fimAnterior)) continue;
			itens.push({ REG: '0205', DESCR_ANT_ITEM: descr, DT_INI: ini, DT_FIM: fim, COD_ANT_ITEM: '' });
			fimAnterior = fim;
		}
	}
	// o Guia não aceita a descrição igual ao código da unidade
	for (const sigla of [...unidades.keys()].sort()) {
		const d = unidades.get(sigla);
		registros.push({ REG: '0190', UNID: sigla, DESCR: d && d.toUpperCase() !== sigla ? d : `UNIDADE ${sigla}` });
	}
	registros.push(...itens);
	for (const cod of [...ref.naturezas].sort((a, b) => a - b)) registros.push({ REG: '0400', COD_NAT: String(cod), DESCR_NAT: cortar(naturezas.get(cod), 255) || `TRANSACAO ${cod}` });
	avisos.push(...ref.avisos);
	return registros;
}

/** Bloco 0 inteiro. estabelecimentos = [{ empresa, ref, naturezas (Map código -> nome), comDocumentos }]; a matriz sai sempre. */
async function montar(ctx, matriz, estabelecimentos, resumo) {
	const registros = [montar0000(ctx, matriz), montar0100(ctx, matriz), ...montar0110(ctx, resumo)];
	for (const e of estabelecimentos) {
		if (e.comDocumentos || Number(e.empresa.FILIAL) === Number(matriz.FILIAL)) registros.push(...await montar0140(ctx, e.empresa, e.ref, e.naturezas));
	}
	registros.push(...ctx.contas.registros0500());
	return registros;
}

module.exports = { montar, atividade, semAcento };
