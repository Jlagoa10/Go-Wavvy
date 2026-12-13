"use strict";

const perguntas = [
  ["Um letreiro tem 16 linhas de 27 luzes, com 19 apagadas. Quantas estão acesas?", 413],
  ["Um cinema tem 18 fileiras com 24 lugares. Se 67 estão vazios, quantas pessoas estão sentadas?", 365],
  ["Um robô percorre 35 metros por minuto. Quanto percorre em 12 minutos, em metros?", 420],
  ["Uma horta tem 9 canteiros com 17 girassóis cada. Depois de plantar mais 26, quantos há?", 179],
  ["Uma máquina monta 23 peças por hora. Quantas peças monta em 16 horas?", 368],
  ["Uma equipe separou 7 caixas com 34 bolinhas cada e encontrou mais 15 no chão. Quantas bolinhas há?", 253],
  ["Uma trilha tem 6 trechos de 145 metros e um último trecho de 75 metros. Quantos metros ela tem?", 945],
  ["Um clube comprou 13 pacotes de 32 cartas e doou 48 cartas. Com quantas ficou?", 368],
];
const totalRodadas = 5;
const $ = (id) => document.getElementById(id);
const cfg = window.FAIXA_CFG;
const client = cfg && window.supabase?.createClient(cfg.url, cfg.key);
const jogadorId = crypto.randomUUID();
let canal, estado, anfitriao, baralho, palpites, desafios, espera, ocupado = false;

function mensagem(texto = "") {
  $("status").textContent = texto;
  $("status").hidden = !texto;
}

function enviar(tipo, dados = {}) {
  return canal.send({ type: "broadcast", event: "partida", payload: { tipo, ...dados } });
}

function publicar() {
  estado.versao++;
  enviar("estado", { estado });
  renderizar();
}

function receber({ tipo, id, nome, rodada, minimo, maximo, alvo, estado: recebido }) {
  if (!anfitriao) {
    if (tipo === "encerrar" && estado?.host === id) {
      desconectar("O anfitrião encerrou a sala.");
    } else if (tipo === "estado" && Array.isArray(recebido?.jogadores)
      && recebido.jogadores.some((p) => p.id === jogadorId)
      && (!estado || (recebido.host === estado.host && recebido.versao > estado.versao))) {
      const entrou = !estado;
      estado = recebido;
      if (entrou) mensagem();
      clearTimeout(espera);
      renderizar();
    }
    return;
  }

  if (tipo === "entrar" && estado.fase === "lobby" && typeof id === "string"
    && typeof nome === "string" && nome.trim() && estado.jogadores.length < 8
    && !estado.jogadores.some((p) => p.id === id)) {
    estado.jogadores.push({ id, nome: nome.trim().slice(0, 24), pontos: 0 });
    publicar();
  }
  if (tipo === "sair" && estado.fase === "lobby" && id !== jogadorId) {
    estado.jogadores = estado.jogadores.filter((p) => p.id !== id);
    publicar();
  }
  if (tipo === "palpite") registrar(id, rodada, minimo, maximo);
  if (tipo === "desafio") registrarDesafio(id, rodada, alvo);
}

function registrar(id, rodada, minimo, maximo) {
  if (estado.fase !== "palpite" || rodada !== estado.rodada || palpites.has(id)
    || !estado.jogadores.some((p) => p.id === id) || !faixaValida(minimo, maximo)) return;
  palpites.set(id, { minimo, maximo });
  estado.enviaram.push(id);
  if (palpites.size === estado.jogadores.length) abrirDesafios();
  else publicar();
}

function faixaValida(minimo, maximo) {
  return Number.isInteger(minimo) && Number.isInteger(maximo) && minimo >= 0
    && minimo <= maximo && maximo <= 10000;
}

function vencedoresDaRodada(palpites, resposta) {
  const certos = [...palpites].filter(([, f]) => f.minimo <= resposta && resposta <= f.maximo);
  const menor = Math.min(...certos.map(([, f]) => f.maximo - f.minimo));
  return certos.filter(([, f]) => f.maximo - f.minimo === menor).map(([id]) => id);
}

function abrirDesafios() {
  if (!palpites.size) return revelar();
  estado.fase = "desafio";
  estado.faixas = Object.fromEntries(palpites);
  publicar();
}

function registrarDesafio(id, rodada, alvo) {
  if (estado.fase !== "desafio" || rodada !== estado.rodada || desafios.has(id)
    || !estado.jogadores.some((p) => p.id === id)
    || (alvo !== null && (alvo === id || !palpites.has(alvo)))) return;
  desafios.set(id, alvo);
  estado.decidiram.push(id);
  if (desafios.size === estado.jogadores.length) revelar();
  else publicar();
}

function revelar() {
  const resposta = baralho[estado.rodada - 1][1];
  const vencedores = vencedoresDaRodada(palpites, resposta);
  const pontosDesafio = new Map();
  for (const [autor, alvo] of desafios) {
    if (!alvo) continue;
    const faixa = palpites.get(alvo);
    const ganhou = faixa.minimo <= resposta && resposta <= faixa.maximo ? alvo : autor;
    pontosDesafio.set(ganhou, (pontosDesafio.get(ganhou) || 0) + 1);
  }
  for (const jogador of estado.jogadores) {
    jogador.pontos += Number(vencedores.includes(jogador.id)) + (pontosDesafio.get(jogador.id) || 0);
  }
  estado.resultado = { resposta, vencedores, faixas: Object.fromEntries(palpites), pontosDesafio: Object.fromEntries(pontosDesafio) };
  estado.fase = "resultado";
  publicar();
}

function avancar() {
  switch (estado.fase) {
    case "lobby":
      if (estado.jogadores.length < 2) return;
      baralho = embaralhar(perguntas);
      break;
    case "palpite":
      abrirDesafios();
      return;
    case "desafio":
      revelar();
      return;
    case "resultado":
      if (estado.rodada === totalRodadas) {
        estado.fase = "fim";
        publicar();
        return;
      }
      break;
    default:
      return;
  }
  estado.rodada++;
  estado.pergunta = baralho[estado.rodada - 1][0];
  estado.fase = "palpite";
  estado.enviaram = [];
  estado.decidiram = [];
  estado.faixas = null;
  estado.resultado = null;
  palpites = new Map();
  desafios = new Map();
  publicar();
}

function embaralhar(itens) {
  const lista = [...itens];
  for (let i = lista.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [lista[i], lista[j]] = [lista[j], lista[i]];
  }
  return lista;
}

function conectar(criar) {
  if (canal || !$("nome").reportValidity()) return;
  const nome = $("nome").value.trim();
  if (!nome) return mensagem("Digite seu nome.");
  if (!client) return mensagem("Não foi possível carregar o serviço de salas.");
  const alfabeto = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const codigo = criar
    ? Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) => alfabeto[n % alfabeto.length]).join("")
    : $("codigo").value.trim().toUpperCase();
  if (!/^[A-Z2-9]{6}$/.test(codigo)) return mensagem("Digite o código de seis caracteres.");
  anfitriao = criar;
  if (criar) estado = { host: jogadorId, codigo, fase: "lobby", rodada: 0, versao: 0, jogadores: [{ id: jogadorId, nome, pontos: 0 }], enviaram: [] };
  mensagem("Conectando à sala…");
  const conexao = client.channel("palpite-em-faixa-v2-" + codigo, { config: { broadcast: { ack: true } } });
  canal = conexao;
  espera = setTimeout(() => desconectar("Sala indisponível. Confira o código ou tente novamente."), 9000);
  conexao.on("broadcast", { event: "partida" }, ({ payload }) => {
    if (canal === conexao && payload) receber(payload);
  }).subscribe((status) => {
    if (canal !== conexao) return;
    if (status === "SUBSCRIBED") {
      if (criar) {
        clearTimeout(espera);
        mensagem();
        renderizar();
      } else {
        enviar("entrar", { id: jogadorId, nome });
      }
    }
    if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
      desconectar("A conexão com a sala caiu. Tente entrar novamente.");
    }
  });
}

function desconectar(texto = "") {
  clearTimeout(espera);
  const anterior = canal;
  canal = estado = null;
  if (anterior) client.removeChannel(anterior);
  ocupado = false;
  $("linkConvite").hidden = true;
  $("regrasPartida").open = false;
  mensagem(texto);
  renderizar();
}

let rodadaNaTela = 0;
function renderizar() {
  $("inicio").hidden = Boolean(estado);
  $("partida").hidden = !estado;
  if (!estado) {
    rodadaNaTela = 0;
    return;
  }
  const { codigo, fase, rodada, pergunta, jogadores, enviaram, resultado } = estado;
  $("sala").textContent = codigo;
  $("partida").dataset.fase = fase;
  $("faseCurta").textContent = fase === "lobby" ? "Sala de espera" : fase === "fim" ? "Fim de jogo" : `Rodada ${rodada}/${totalRodadas}`;
  $("convite").hidden = fase !== "lobby";
  $("codigoGrande").textContent = codigo;
  $("tituloPlacar").textContent = fase === "lobby" ? `Jogadores (${jogadores.length})` : "Placar";
  $("fase").textContent = fase === "lobby" ? "Sala de espera" : fase === "fim" ? "Placar final" : `Rodada ${rodada} de ${totalRodadas}`;
  $("fase").hidden = fase === "lobby";
  $("pergunta").textContent = ["palpite", "desafio", "resultado"].includes(fase) ? pergunta : "";
  $("faixa").hidden = fase !== "palpite" || enviaram.includes(jogadorId);
  $("desafio").hidden = fase !== "desafio" || estado.decidiram.includes(jogadorId);
  if (!$("desafio").hidden) {
    const anterior = $("alvo").value;
    const opcoes = jogadores.filter(({ id }) => id !== jogadorId && Object.hasOwn(estado.faixas, id));
    $("alvo").replaceChildren(new Option("Selecione uma faixa", ""), ...opcoes.map(({ id, nome }) => {
      const faixa = estado.faixas[id];
      return new Option(`${nome} · ${faixa.minimo}–${faixa.maximo}`, id);
    }));
    if (opcoes.some(({ id }) => id === anterior)) $("alvo").value = anterior;
    $("contestar").disabled = !opcoes.length;
  }
  if (rodadaNaTela !== rodada) {
    rodadaNaTela = rodada;
    $("faixa").reset();
  }
  $("progresso").textContent = fase === "lobby" ? (jogadores.length < 2 ? "Aguardando mais jogadores para começar." : `${jogadores.length} de 8 jogadores · ${totalRodadas} rodadas`)
    : fase === "palpite" ? `${enviaram.length}/${jogadores.length} palpites enviados`
    : fase === "desafio" ? `${estado.decidiram.length}/${jogadores.length} decidiram. Conteste uma faixa ou passe.`
    : fase === "resultado" ? `Resposta: ${resultado.resposta}. ${resultado.vencedores.length ? "Faixas vencedoras marcadas no placar." : "Nenhuma faixa acertou."}`
    : "";
  const lista = fase === "fim" ? [...jogadores].sort((a, b) => b.pontos - a.pontos) : jogadores;
  $("placar").replaceChildren(...lista.map(({ id, nome, pontos }) => {
    const item = document.createElement("li");
    const faixa = fase === "resultado" ? resultado.faixas[id] : null;
    const venceu = fase === "resultado" && resultado.vencedores.includes(id);
    const bonus = fase === "resultado" ? resultado.pontosDesafio[id] : 0;
    if (fase === "lobby") {
      const avatar = document.createElement("span");
      avatar.className = "av";
      avatar.setAttribute("aria-hidden", "true");
      avatar.textContent = nome.slice(0, 1).toUpperCase();
      item.className = "player";
      item.append(avatar, `${nome}${id === jogadorId ? " (você)" : ""}${id === estado.host ? " · anfitrião" : ""}`);
      return item;
    }
    item.textContent = `${nome}${id === jogadorId ? " (você)" : ""} · ${pontos} pt${faixa ? ` · ${faixa.minimo}–${faixa.maximo}` : ""}${venceu ? " · +1 pela faixa" : ""}${bonus ? ` · +${bonus} por contestação` : ""}`;
    return item;
  }));
  $("avancar").hidden = !anfitriao || fase === "fim";
  $("avancar").disabled = fase === "lobby" && jogadores.length < 2;
  $("avancar").textContent = fase === "lobby" ? "Começar partida" : fase === "palpite" ? "Encerrar palpites"
    : fase === "desafio" ? "Revelar resposta"
    : rodada === totalRodadas ? "Ver placar final" : "Próxima rodada";
}

$("criar").onclick = () => conectar(true);
const codigoConvite = new URLSearchParams(location.search).get("sala")?.toUpperCase();
if (/^[A-Z2-9]{6}$/.test(codigoConvite || "")) $("codigo").value = codigoConvite;

const regrasDaSala = $("regras").cloneNode(true);
regrasDaSala.removeAttribute("id");
regrasDaSala.className = "rules";
$("regrasPartida").append(regrasDaSala);

$("convidar").onclick = async () => {
  if (!estado) return;
  const url = new URL("/games/palpite-em-faixa/", location.origin);
  url.searchParams.set("sala", estado.codigo);
  try {
    await navigator.clipboard.writeText(url.href);
    mensagem("Link da sala copiado.");
  } catch {
    $("linkConvite").hidden = false;
    $("urlConvite").value = url.href;
    $("urlConvite").select();
  }
};
$("entrada").onsubmit = (evento) => { evento.preventDefault(); conectar(false); };
$("avancar").onclick = avancar;
$("sair").onclick = async () => {
  const anterior = canal;
  await enviar(anfitriao ? "encerrar" : "sair", { id: jogadorId });
  if (canal === anterior) desconectar();
};

async function decidirDesafio(alvo) {
  if (!estado || estado.fase !== "desafio" || ocupado || estado.decidiram.includes(jogadorId)) return;
  mensagem();
  const dados = { id: jogadorId, rodada: estado.rodada, alvo };
  if (anfitriao) return registrarDesafio(dados.id, dados.rodada, dados.alvo);
  ocupado = true;
  try {
    if (await enviar("desafio", dados) !== "ok") mensagem("O envio falhou. Tente novamente.");
  } finally {
    ocupado = false;
  }
}

$("desafio").onsubmit = (evento) => {
  evento.preventDefault();
  if ($("alvo").value) decidirDesafio($("alvo").value);
};
$("passar").onclick = () => decidirDesafio(null);
$("faixa").onsubmit = async (evento) => {
  evento.preventDefault();
  if (!estado || ocupado || estado.enviaram.includes(jogadorId)) return;
  const minimo = $("minimo").valueAsNumber;
  const maximo = $("maximo").valueAsNumber;
  if (!faixaValida(minimo, maximo)) return mensagem("O mínimo deve ser menor ou igual ao máximo.");
  mensagem();
  if (anfitriao) return registrar(jogadorId, estado.rodada, minimo, maximo);
  ocupado = $("enviar").disabled = true;
  try {
    if (await enviar("palpite", { id: jogadorId, rodada: estado.rodada, minimo, maximo }) !== "ok") {
      mensagem("O envio falhou. Tente novamente.");
    }
  } finally {
    ocupado = $("enviar").disabled = false;
  }
};
