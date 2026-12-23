const formatar = require('./formatar');

/*
 * SPED Fiscal: escritor do arquivo (decisão 3 da etapa 2, docs/sped_fiscal/motor.md). Recebe os registros como objetos
 * ({ REG: '0150', COD_PART: 'C1', NOME: '...' }), na ordem do arquivo, valida cada um contra o leiaute da versão e monta
 * as linhas |REG|campo|...|.
 *
 * Gera sozinho:
 *   - a abertura (x001) e o encerramento (x990) de cada bloco, com o indicador de movimento (0 com dados, 1 sem dados:
 *     IND_MOV, ou IND_DAD no B001) e a quantidade de linhas do bloco (o 0990 conta também o 0000);
 *   - os blocos que ninguém preencheu, vazios, na ordem do Guia (0, B, C, D, E, G, H, K, 1, 9);
 *   - o bloco 9: 9001, um 9900 por registro presente (inclusive 9900, 9990 e 9999), 9990 (com o 9999) e 9999 (todas
 *     as linhas do arquivo).
 *
 * Valida: registro do leiaute, ordem dos blocos, hierarquia (o pai do registro precisa ser o último registro do nível
 * de cima), tipo, tamanho (exato quando o leiaute marca com asterisco), decimais com vírgula, datas ddmmaaaa,
 * obrigatoriedade (nas entradas ou nas saídas, pelo IND_OPER do próprio registro ou do registro pai) e campos que não
 * existem no registro. Os problemas ficam em `erros` (com a linha, o registro e o campo); nada é lançado, para a
 * validação prévia mostrar tudo de uma vez.
 *
 * A SPED Contribuições (services/sped_contribuicoes) usa o mesmo escritor com a ordem de blocos dela (opção `blocos`) e com
 * os blocos que só saem quando há registros (`opcionais`, o P).
 *
 * Metadados do objeto (não vão para o arquivo): `_dispensar` (true ou lista de campos) dispensa a obrigatoriedade nas
 * exceções do Guia (ex.: C100 cancelado só com os campos de identificação); `_saida` força a coluna de saídas.
 *
 * Saída: Latin-1 (ISO 8859-1), cada linha terminada por CR LF (NT 2026.001, item 2.1.1, alíneas a e g).
 */

const BLOCOS = ['0', 'B', 'C', 'D', 'E', 'G', 'H', 'K', '1', '9'];
const FIM_LINHA = '\r\n';

class Escritor {
	/** @param leiaute objeto de leiaute.carregar()/doArquivo(); opções: blocos (ordem do arquivo) e opcionais (sem registros, não saem) */
	constructor(leiaute, { blocos = BLOCOS, opcionais = [] } = {}) {
		this.leiaute = leiaute;
		this.blocos = blocos;
		this.opcionais = new Set(opcionais);
		this.linhas = []; // { reg, def, valores, linha }
		this.erros = [];
		this.blocoAtual = null;
		this.blocosFechados = new Set();
		this.pilha = [];
		this.finalizado = false;
	}

	erro(linha, reg, campo, mensagem) {
		this.erros.push({ linha, reg, campo: campo || null, mensagem });
	}

	def(reg) {
		const d = this.leiaute.registros.get(reg);
		if (!d) throw new Error(`Registro ${reg} não existe no leiaute ${this.leiaute.codVer}.`);
		return d;
	}

	push(reg, valores) {
		const linha = this.linhas.length + 1;
		this.linhas.push({ reg, valores, linha });
		return linha;
	}

	/** Abre o bloco (e os anteriores que ficaram de fora, vazios). */
	abrirBloco(bloco) {
		if (this.finalizado) throw new Error('Arquivo já finalizado.');
		if (this.blocoAtual === bloco) return;
		const i = this.blocos.indexOf(bloco);
		if (i < 0) throw new Error(`Bloco ${bloco} desconhecido.`);
		if (this.blocosFechados.has(bloco) || (this.blocoAtual && this.blocos.indexOf(this.blocoAtual) > i)) {
			throw new Error(`Bloco ${bloco} fora de ordem: o arquivo já está no bloco ${this.blocoAtual || this.blocos.find((b) => this.blocosFechados.has(b))}.`);
		}
		if (this.blocoAtual) this.fecharBloco();
		for (const anterior of this.blocos.slice(0, i)) {
			if (!this.blocosFechados.has(anterior) && !this.opcionais.has(anterior)) {
				if (anterior === '0') throw new Error('O bloco 0 (com o registro 0000) precisa vir antes dos demais.');
				this.abrirBloco(anterior);
				this.fecharBloco();
			}
		}
		if (bloco === '0' && (!this.linhas.length || this.linhas[0].reg !== '0000')) throw new Error('O registro 0000 precisa ser o primeiro do arquivo.');
		this.blocoAtual = bloco;
		this.inicioBloco = bloco === '0' ? 0 : this.linhas.length; // o 0990 conta o 0000
		this.abertura = this.push(`${bloco}001`, {});
		this.pilha = [this.linhas[0] && this.linhas[0].reg === '0000' ? this.linhas[0].valores : null, { REG: `${bloco}001` }];
	}

	/** Fecha o bloco atual com o x990 e acerta o indicador de movimento do x001. */
	fecharBloco() {
		const bloco = this.blocoAtual;
		if (!bloco) return;
		const abertura = this.linhas[this.abertura - 1];
		const comDados = this.linhas.length > this.abertura; // algo depois do x001
		const defAbertura = this.def(abertura.reg);
		const campoInd = defAbertura.campos[1].campo; // IND_MOV ou IND_DAD
		abertura.valores = { REG: abertura.reg, [campoInd]: comDados ? '0' : '1' };
		if (bloco === '9') {
			this.blocoAtual = null;
			this.blocosFechados.add(bloco);
			return;
		}
		const reg990 = `${bloco}990`;
		const def990 = this.def(reg990);
		const qtd = this.linhas.length - this.inicioBloco + 1;
		this.push(reg990, { REG: reg990, [def990.campos[1].campo]: qtd });
		this.blocoAtual = null;
		this.blocosFechados.add(bloco);
		this.pilha = [];
	}

	/** IND_OPER do próprio registro ou do pai mais próximo: '1' = saída. */
	saida(obj, nivel) {
		if (obj._saida !== undefined) return !!obj._saida;
		if (obj.IND_OPER !== undefined && obj.IND_OPER !== null && obj.IND_OPER !== '') return String(obj.IND_OPER) === '1';
		for (let n = nivel - 1; n >= 0; n--) {
			const p = this.pilha[n];
			if (p && p.IND_OPER !== undefined && p.IND_OPER !== null && p.IND_OPER !== '') return String(p.IND_OPER) === '1';
		}
		return false;
	}

	/** Acrescenta um registro (objeto com REG e os campos pelo nome do leiaute). */
	adicionar(obj) {
		if (!obj || !obj.REG) throw new Error('Registro sem REG.');
		const reg = String(obj.REG);
		const def = this.def(reg);
		if (/^.(001|990)$/.test(reg) || /^9(001|900|990|999)$/.test(reg)) throw new Error(`O registro ${reg} é gerado pelo escritor.`);
		if (reg === '0000') {
			if (this.linhas.length) throw new Error('O registro 0000 já foi informado.');
			this.push(reg, obj);
			const linha = 1;
			this.validar(def, obj, linha, false);
			this.abrirBloco('0');
			return;
		}
		if (this.blocoAtual !== def.bloco) this.abrirBloco(def.bloco);
		const linha = this.push(reg, obj);
		// hierarquia: o pai precisa ser o último registro do nível de cima
		const pai = this.pilha[def.nivel - 1];
		if (def.nivel >= 2 && (!pai || pai.REG !== def.pai)) {
			this.erro(linha, reg, null, `registro fora da hierarquia: deve vir depois de um ${def.pai}${pai ? ` (veio depois de ${pai.REG})` : ''}`);
		}
		this.pilha[def.nivel] = obj;
		this.pilha.length = def.nivel + 1;
		this.validar(def, obj, linha, this.saida(obj, def.nivel));
	}

	/** Vários registros do mesmo bloco, na ordem. */
	bloco(letra, registros = []) {
		let lista = registros;
		if (letra === '0' && lista.length && lista[0].REG === '0000') {
			this.adicionar(lista[0]); // o 0000 abre o bloco 0
			lista = lista.slice(1);
		} else {
			this.abrirBloco(letra);
		}
		for (const r of lista) this.adicionar(r);
		this.fecharBloco();
	}

	validar(def, obj, linha, saida) {
		const nomes = new Set(def.campos.map((c) => c.campo));
		const conhecidos = (this.leiaute.camposConhecidos && this.leiaute.camposConhecidos.get(def.reg)) || nomes;
		for (const k of Object.keys(obj)) {
			if (k.startsWith('_') || nomes.has(k)) continue;
			if (!conhecidos.has(k)) this.erro(linha, def.reg, k, `campo ${k} não existe no registro ${def.reg}`);
			// campo de outra versão do leiaute (ex.: IND_BENEFICIO no 020) é ignorado
		}
		const dispensar = obj._dispensar === true ? null : new Set(obj._dispensar || []);
		for (const c of def.campos) {
			if (c.n === 1) continue;
			const valor = obj[c.campo];
			const r = formatar.campo(c, valor);
			if (r.erro) this.erro(linha, def.reg, c.campo, r.erro);
			const obrig = (saida && c.obrigSaida) || c.obrig;
			const dispensado = obj._dispensar === true || (dispensar && dispensar.has(c.campo));
			if (obrig === 'O' && r.texto === '' && !r.erro && !dispensado) this.erro(linha, def.reg, c.campo, 'campo obrigatório não informado');
			if (obrig === 'N' && r.texto !== '') this.erro(linha, def.reg, c.campo, 'campo não deve ser informado');
		}
	}

	montarLinha(reg, valores) {
		const def = this.def(reg);
		const partes = def.campos.map((c) => (c.n === 1 ? reg : formatar.campo(c, valores[c.campo]).texto));
		return `|${partes.join('|')}|`;
	}

	/** Fecha o arquivo (blocos que faltam, bloco 9, 9999) e devolve o texto, as contagens e os erros. */
	finalizar() {
		if (this.finalizado) throw new Error('Arquivo já finalizado.');
		if (!this.linhas.length || this.linhas[0].reg !== '0000') throw new Error('O arquivo precisa começar pelo registro 0000.');
		this.abrirBloco('9');
		// contagem antes do bloco 9
		const totais = new Map();
		for (const l of this.linhas) totais.set(l.reg, (totais.get(l.reg) || 0) + 1);
		totais.delete('9001');
		const regs = [...totais.keys(), '9001', '9900', '9990', '9999'];
		const qtd9900 = regs.length;
		const contagem = new Map(totais);
		contagem.set('9001', 1);
		contagem.set('9900', qtd9900);
		contagem.set('9990', 1);
		contagem.set('9999', 1);
		for (const reg of regs) this.push('9900', { REG: '9900', REG_BLC: reg, QTD_REG_BLC: contagem.get(reg) });
		const qtdBloco9 = 1 + qtd9900 + 1 + 1; // 9001 + 9900s + 9990 + 9999
		this.fecharBloco(); // acerta o 9001 (IND_MOV 0)
		this.push('9990', { REG: '9990', QTD_LIN_9: qtdBloco9 });
		this.push('9999', { REG: '9999', QTD_LIN: this.linhas.length + 1 });
		this.finalizado = true;
		const texto = this.linhas.map((l) => this.montarLinha(l.reg, l.valores)).join(FIM_LINHA) + FIM_LINHA;
		return { texto, qtdLinhas: this.linhas.length, totais: Object.fromEntries(contagem), erros: this.erros };
	}
}

/** Texto do arquivo em Latin-1 (o escritor já trocou o que não existe nessa codificação). */
const paraLatin1 = (texto) => Buffer.from(texto, 'latin1');

module.exports = { Escritor, paraLatin1, BLOCOS, FIM_LINHA };
